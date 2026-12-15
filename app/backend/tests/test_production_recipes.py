import json
import tempfile
import unittest
from pathlib import Path
import production_recipes as recipes

class RecipeTests(unittest.TestCase):
    def setUp(self):
        self.recipe = {"schema_version":1,"id":"test-recipe","revision":1,"name":"Test","stages":[{"id":"one","capability":"inventory","approval":"automatic","enabled":True}]}

    def test_builtin_and_import(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.assertTrue(recipes.catalog(root)["recipes"])
            recipes.install(root,json.dumps(self.recipe).encode())
            self.assertEqual(recipes.catalog(root)["recipes"][-1]["recipe"],self.recipe)
            self.assertEqual(recipes.install(root,json.dumps(self.recipe).encode())["outcome"],"existing")

    def test_invalid_inputs(self):
        for patch in ({"id":"../escape"},{"schema_version":True},{"stages":[]},{"command":"run"}):
            with self.subTest(patch=patch),self.assertRaises(ValueError):
                recipes.validate({**self.recipe,**patch})
        self.recipe["stages"][0]["capability"]="shell"
        with self.assertRaises(ValueError):
            recipes.validate(self.recipe)

    def test_builtin_roundtrip_and_modified_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            builtin=recipes.catalog(root)["recipes"][0]["recipe"]
            result=recipes.install(root,json.dumps(builtin).encode())
            self.assertEqual((result["origin"],result["outcome"]),("builtin","existing"))
            modified={**builtin,"name":"My production"}
            result=recipes.install(root,json.dumps(modified).encode())
            self.assertEqual((result["origin"],result["outcome"]),("custom","copied"))
            self.assertNotEqual(result["recipe"]["id"],builtin["id"])
            self.assertEqual(recipes.install(root,json.dumps(modified).encode())["outcome"],"existing")
            self.assertEqual(recipes.catalog(root)["recipes"][0]["recipe"],builtin)

    def test_conflicting_custom_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            recipes.install(root,json.dumps(self.recipe).encode())
            modified={**self.recipe,"name":"Modified"}
            result=recipes.install(root,json.dumps(modified).encode())
            self.assertEqual(result["outcome"],"revised")
            self.assertEqual(result["recipe"]["revision"],2)
            self.assertEqual(recipes.install(root,json.dumps(modified).encode())["outcome"],"existing")
            self.assertEqual(len([r for r in recipes.catalog(root)["recipes"] if r["origin"]=="custom"]),2)
