import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkPublishQualityGate,
  formatQualityGateFailures,
} from '../src/engine/publish-quality-gate.js';

function goodFiles() {
  return [
    {
      path: 'README.md',
      content: [
        '# Demo',
        '## Directory Structure',
        '- `README.md`',
        '- `LICENSE`',
        '- `src/app.py`',
        '- `tests/test_app.py`',
        '## Installation',
        '```bash',
        'git clone https://github.com/Gowthamkumar09/demo-app.git',
        'python --version # stdlib only, zero external pip packages',
        '```',
        '## Usage Examples',
        '```bash',
        'python -m src.app',
        '```',
        'Expected output:',
        '```text',
        'hello demo',
        '```',
        '## Testing',
        '```bash',
        'python -m unittest discover -s tests -v',
        '```',
        '## License',
        'MIT License — see LICENSE.',
      ].join('\n'),
    },
    { path: 'LICENSE', content: 'MIT License\n' },
    {
      path: 'src/app.py',
      content: 'def greet():\n    return "hello demo"\n',
    },
    {
      path: 'tests/test_app.py',
      content: [
        'import unittest',
        'from src.app import greet',
        'class T(unittest.TestCase):',
        '    def test_a(self): self.assertEqual(greet(), "hello demo")',
        '    def test_b(self): self.assertTrue(greet())',
        '    def test_c(self): self.assertIn("demo", greet())',
      ].join('\n'),
    },
  ];
}

test('gate passes a complete honest app', () => {
  const res = checkPublishQualityGate({
    slug: 'demo-app',
    language: 'python',
    files: goodFiles(),
    expectedFiles: goodFiles().map((f) => f.path),
    buildStatus: 'passed',
    testStatus: 'passed',
  });
  assert.equal(res.ok, true, res.failures.join('; '));
});

test('gate holds aurorua-style app: overstated, no LICENSE, no example', () => {
  const files = [
    {
      path: 'README.md',
      content:
        '# Aurorua\nPerception modules, execution adapters, robot-data pipelines and reflective fine-tuning.\n- `PORT` default 3000\nMIT License\n',
    },
    { path: 'src/app.py', content: 'print("sim")\n' },
    {
      path: 'tests/test_app.py',
      content: 'def test_x():\n    assert True\n',
    },
  ];
  const res = checkPublishQualityGate({ slug: 'aurorua-toolkit', files });
  assert.equal(res.ok, false);
  const text = formatQualityGateFailures(res);
  assert.match(text, /quality-gate-held/);
  assert.match(text, /LICENSE/);
  assert.match(text, /trivial/);
  assert.match(text, /git clone/);
  assert.match(text, /PORT\/HOST/);
  assert.match(text, /fine-tuning/);
});

test('gate fails when publish set omits an app file', () => {
  const res = checkPublishQualityGate({
    slug: 'demo-app',
    files: goodFiles(),
    expectedFiles: [...goodFiles().map((f) => f.path), 'src/extra.py'],
  });
  assert.equal(res.ok, false);
  assert.match(res.failures.join(';'), /missing app file.*src\/extra\.py/);
});

test('gate fails unlisted files and failed verification', () => {
  const files = goodFiles();
  files.push({ path: 'src/hidden.py', content: 'x = 1\n' });
  const res = checkPublishQualityGate({
    slug: 'demo-app',
    files,
    buildStatus: 'passed',
    testStatus: 'failed',
  });
  assert.equal(res.ok, false);
  assert.match(res.failures.join(';'), /does not list: src\/hidden\.py/);
  assert.match(res.failures.join(';'), /test status is "failed"/);
});

test('gate is language-agnostic: Java app passes', () => {
  const files = [
    {
      path: 'README.md',
      content: [
        '# Java Demo',
        '- `README.md`',
        '- `LICENSE`',
        '- `src/Main.java`',
        '- `tests/TestRunner.java`',
        '```bash',
        'git clone https://github.com/Gowthamkumar09/java-demo.git',
        'javac -version # JDK 17+',
        '```',
        '## Usage Examples',
        '```bash',
        'javac -d out src/Main.java && java -cp out Main',
        '```',
        'Expected output: PASS',
        '```bash',
        'javac -d out src/Main.java tests/TestRunner.java && java -ea -cp out TestRunner',
        '```',
      ].join('\n'),
    },
    { path: 'LICENSE', content: 'MIT License\n' },
    {
      path: 'src/Main.java',
      content: 'public class Main { static int add(int a,int b){return a+b;} }',
    },
    {
      path: 'tests/TestRunner.java',
      content:
        'public class TestRunner { public static void main(String[] a){ assert Main.add(1,2)==3; assert Main.add(0,0)==0; assert Main.add(-1,1)==0; System.out.println("PASS"); } }',
    },
  ];
  const res = checkPublishQualityGate({
    slug: 'java-demo',
    language: 'java',
    files,
    buildStatus: 'passed',
    testStatus: 'passed',
  });
  assert.equal(res.ok, true, res.failures.join('; '));
});
