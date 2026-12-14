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
            with self.assertRaises(ValueError):
                recipes.install(root,json.dumps(self.recipe).encode())

    def test_invalid_inputs(self):
        for patch in ({"id":"../escape"},{"schema_version":True},{"stages":[]},{"command":"run"}):
            with self.subTest(patch=patch),self.assertRaises(ValueError):
                recipes.validate({**self.recipe,**patch})
        self.recipe["stages"][0]["capability"]="shell"
        with self.assertRaises(ValueError):
            recipes.validate(self.recipe)

    def test_reserved_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.recipe["id"]="tws-stem-production"
            with self.assertRaises(ValueError):
                recipes.install(Path(tmp),json.dumps(self.recipe).encode())
