import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json
import subprocess
from types import SimpleNamespace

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

    def test_watch_missing_mount_and_thresholds(self):
        with patch.object(space.os.path, 'ismount', return_value=False), \
             patch.object(space.shutil, 'disk_usage', return_value=(100, 69, 31)), \
             patch.object(space.syslog, 'syslog') as log:
            self.assertFalse(space.watch())
            self.assertEqual(log.call_args.args[0], space.syslog.LOG_CRIT)
            self.assertIn('/data', log.call_args.args[1])
        with patch.object(space.os.path, 'ismount', return_value=True), \
             patch.object(space.os, 'stat', side_effect=[SimpleNamespace(st_dev=2), SimpleNamespace(st_dev=1)]), \
             patch.object(space.shutil, 'disk_usage', side_effect=[(100, 80, 20), (100, 90, 10)]), \
             patch.object(space.syslog, 'syslog') as log:
            self.assertTrue(space.watch())
            self.assertEqual([c.args[0] for c in log.call_args_list], [space.syslog.LOG_WARNING, space.syslog.LOG_CRIT])

    def test_maintenance_protects_successful_versions_even_after_three_failed_builds(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            history = ['release-c', 'release-b', 'release-a']
            (root / 'retained.json').write_text(json.dumps(history))
            for version in history:
                app = root / ('nori-' + version) / 'app'
                (app / 'node_modules').mkdir(parents=True)
                (app / 'payload/.next').mkdir(parents=True)
                (app / 'payload/.next/BUILD_ID').write_text(version)
                release = root / version
                release.mkdir()
                for name, value in [('build.exit','0'), ('rollout.exit','0'), ('rollout.log','finalized'), ('verified',version), ('assets','file'), ('post.log','Public asset verified')]:
                    (release / name).write_text(value)
            def inspect(*args):
                if args[0] == 'inspect':
                    return 'release-c healthy\nrelease-c healthy'
                tag = args[2].split(':')[1]
                return {'before-release-c':'release-b','before-release-b':'release-a'}.get(tag, tag)
            with patch.object(space, 'ROOT', root), patch.object(space, 'RELEASES', root), \
                 patch.object(space.os, 'getuid', return_value=0), patch.object(space, 'docker', side_effect=inspect):
                with patch.object(space, 'workspace', side_effect=lambda v: root / ('nori-' + v)):
                    protected = space.protected()
                    self.assertEqual(protected, history)
                    (root / 'release-a/rollout.exit').write_text('1')
                    with self.assertRaises(RuntimeError):
                        space.protected()
            # Exercise the actual shell loop in an isolated directory. Capture deletions as output.
            script = (Path(__file__).parent.parent / 'disk-maintenance.sh').read_text()
            loop = script[script.index('prune_keep_newest()'):script.index('prune_old_release_images()')]
            dirs = root / 'fixtures'
            dirs.mkdir()
            for i, name in enumerate(['retired', *reversed(history), 'failed-a', 'failed-b', 'failed-c']):
                d = dirs / name
                d.mkdir()
                space.os.utime(d, (i + 1, i + 1))
            result = subprocess.check_output(['bash', '-c', 'set -eu\nKEEP_COUNT=5\nLOG=/dev/null\nTS=test\nprotected=$1\nrm(){ echo "$@"; }\n' + loop + '\nprune_keep_newest "$2"', 'fixture', '\n'.join(protected), str(dirs)], text=True)
            self.assertEqual(result.strip(), '-rf ' + str(dirs / 'retired') + '/')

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
