import unittest
from src.app import WorldShopEditor

class TestWorldShopEditor(unittest.TestCase):
    def test_edit_rollout_happy_path(self):
        editor = WorldShopEditor()
        res = editor.edit_rollout([1, 2, 3], [1, 1, 1])
        self.assertEqual(res, [2, 3, 4])

    def test_edit_rollout_dimension_error(self):
        editor = WorldShopEditor()
        with self.assertRaises(ValueError):
            editor.edit_rollout([1, 2], [1, 1, 1])

    def test_edit_rollout_zeros(self):
        editor = WorldShopEditor()
        res = editor.edit_rollout([5, 5], [0, 0])
        self.assertEqual(res, [5, 5])

if __name__ == "__main__":
    unittest.main()
