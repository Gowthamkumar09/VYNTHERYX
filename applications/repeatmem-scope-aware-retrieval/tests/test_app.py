import unittest
from src.app import RepeatMem

class TestRepeatMem(unittest.TestCase):
    def setUp(self):
        self.rm = RepeatMem()
        self.rm.add_item("scope1", "itemA")
        self.rm.add_item("scope1", "itemB")
        self.rm.add_item("scope2", "itemC")

    def test_query_happy_path(self):
        result = self.rm.query("scope1")
        self.assertCountEqual(result, ["itemA", "itemB"])

    def test_query_no_match(self):
        result = self.rm.query("nonexistent")
        self.assertEqual(result, [])

    def test_add_item_type_error(self):
        with self.assertRaises(TypeError):
            self.rm.add_item(123, "invalid")
        with self.assertRaises(TypeError):
            self.rm.add_item("valid", 456)

if __name__ == "__main__":
    unittest.main()
