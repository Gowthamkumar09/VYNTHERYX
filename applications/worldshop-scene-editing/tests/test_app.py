import unittest
from src.app import WorldShopEngine

class TestWorldShopEngine(unittest.TestCase):
    def test_generate_and_edit(self):
        engine = WorldShopEngine()
        cid = engine.generate_chunk("Initial")
        self.assertEqual(engine.chunks[cid], "Initial")
        success = engine.edit_chunk(cid, "Modified")
        self.assertTrue(success)
        self.assertEqual(engine.chunks[cid], "Modified")

    def test_invalid_edit(self):
        engine = WorldShopEngine()
        success = engine.edit_chunk(99, "Bad")
        self.assertFalse(success)

    def test_rollback(self):
        engine = WorldShopEngine()
        cid = engine.generate_chunk("V1")
        engine.edit_chunk(cid, "V2")
        self.assertEqual(engine.chunks[cid], "V2")
        engine.rollback()
        self.assertEqual(engine.chunks[cid], "V1")

if __name__ == "__main__":
    unittest.main()