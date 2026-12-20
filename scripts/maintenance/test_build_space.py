import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json

spec = importlib.util.spec_from_file_location('space', Path(__file__).with_name('build-space.py'))
space = importlib.util.module_from_spec(spec)
spec.loader.exec_module(space)


class BuildSpace(unittest.TestCase):
    def test_thresholds(self):
        self.assertEqual([space.severity(x) for x in [79, 80, 89, 90]], ['normal', 'warning', 'warning', 'critical'])

    def test_rollback_and_repeat(self):
        old = ['c', 'b', 'a']
        self.assertEqual(space.rotation(old, 'c'), old)
        with self.assertRaises(RuntimeError):
            space.rotation(old, 'b')
        with self.assertRaises(RuntimeError):
            space.rotation(['c', 'b'], 'd')

    def test_retire_fourth_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            state = root / 'retained.json'
            state.write_text('["c","b","a"]')
            for v in 'abcd':
                for sub in ('app/node_modules', 'app/payload/.next/cache', 'app/src'):
                    (root / v / sub).mkdir(parents=True)
            previous = {'norivideo:before-d': 'c', 'norivideo:before-c': 'b', 'norivideo:before-b': 'a'}
            def docker(*args):
                return previous[args[2]] if args[0] == 'image' else 'd healthy\nd healthy'
            with patch.object(space, 'ROOT', root), patch.object(space, 'workspace', side_effect=lambda v: root / v), \
                 patch.object(space, 'successful', side_effect=lambda v: v), patch.object(space, 'docker', side_effect=docker), \
                 patch.object(space, 'idle') as idle, patch.object(space.syslog, 'syslog'):
                space.accept('d', False)
                self.assertTrue((root / 'a/app/node_modules').exists())
                idle.side_effect = RuntimeError('busy')
                with self.assertRaises(RuntimeError):
                    space.accept('d', True)
                self.assertEqual(json.loads(state.read_text()), ['c', 'b', 'a'])
                idle.side_effect = None
                space.accept('d', True)
                self.assertEqual(json.loads(state.read_text()), ['d', 'c', 'b'])
                self.assertEqual(space.targets('a'), [])
                self.assertTrue((root / 'a/app/src').is_dir())
                for v in 'bcd':
                    self.assertEqual(len(space.targets(v)), 2)
                (root / 'a/app/node_modules').symlink_to(root / 'd/app/node_modules')
                with self.assertRaises(RuntimeError):
                    space.targets('a')


if __name__ == '__main__':
    unittest.main()
