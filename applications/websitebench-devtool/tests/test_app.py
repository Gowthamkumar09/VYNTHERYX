import http.client
import unittest
import urllib.error
from unittest.mock import patch
from src.app import WebsiteExtractor

class TestWebsiteExtractor(unittest.TestCase):
    def setUp(self):
        self.extractor = WebsiteExtractor()
        self.sample_html = '<html><head></head><body><div></div></body></html>'

    def test_parse_components_structure(self):
        tree = self.extractor.parse_components(self.sample_html)
        self.assertEqual(len(tree), 1)
        self.assertEqual(tree[0]['tag'], 'html')
        self.assertEqual(len(tree[0]['children']), 2)  # head and body

    def test_generate_code_contains_components(self):
        tree = self.extractor.parse_components(self.sample_html)
        code = self.extractor.generate_code(tree)
        self.assertIn('components =', code)
        self.assertIn('html', code)

    def test_invalid_url_raises(self):
        # Hermetic: mock urlopen so CI needs no network/DNS. Both the
        # URLError path and the unwrapped HTTPException path must
        # surface as ValueError.
        with patch('src.app.urllib.request.urlopen',
                   side_effect=urllib.error.URLError('no dns')):
            with self.assertRaises(ValueError):
                self.extractor.fetch_page('http://nonexistent.invalid')
        with patch('src.app.urllib.request.urlopen',
                   side_effect=http.client.BadStatusLine('garbage')):
            with self.assertRaises(ValueError):
                self.extractor.fetch_page('http://example.invalid')

if __name__ == '__main__':
    unittest.main()
