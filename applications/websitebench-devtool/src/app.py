import http.client
import sys, urllib.request, urllib.error
from html.parser import HTMLParser

class ComponentParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack = []
        self.root = []

    def handle_starttag(self, tag, attrs):
        node = {'tag': tag, 'children': []}
        if self.stack:
            self.stack[-1]['children'].append(node)
        else:
            self.root.append(node)
        self.stack.append(node)

    def handle_endtag(self, tag):
        if self.stack and self.stack[-1]['tag'] == tag:
            self.stack.pop()

class WebsiteExtractor:
    def fetch_page(self, url: str) -> str:
        try:
            with urllib.request.urlopen(url) as resp:
                return resp.read().decode('utf-8')
        except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError) as e:
            # URLError covers DNS/refused; HTTPException (e.g.
            # BadStatusLine) and OSError (timeouts/resets) escape
            # urlopen unwrapped and must honour the same contract.
            raise ValueError(f'Unable to fetch URL {url}: {e}')

    def parse_components(self, html: str):
        parser = ComponentParser()
        parser.feed(html)
        return parser.root

    def generate_code(self, tree):
        return '# Generated UI components\ncomponents = ' + repr(tree)

    def extract_and_generate(self, url: str) -> str:
        html = self.fetch_page(url)
        tree = self.parse_components(html)
        return self.generate_code(tree)

def main():
    if len(sys.argv) != 2:
        print('Usage: python -m src.app <url>')
        sys.exit(1)
    url = sys.argv[1]
    extractor = WebsiteExtractor()
    try:
        code = extractor.extract_and_generate(url)
        print(code)
    except ValueError as e:
        print(e)
        sys.exit(1)

if __name__ == '__main__':
    main()
