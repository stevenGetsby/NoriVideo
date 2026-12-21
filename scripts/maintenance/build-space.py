#!/usr/bin/env python3
"""Root-only build workspaces. Run accept only after release verification."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import syslog

ROOT = Path('/data/norivideo/build-work')
RELEASES = Path('/data/norivideo/releases')
LEGACY = ('identity61-1220', 'mobile60-1220', 'member57-1220')
KEEP = 3


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def docker(*args):
    return subprocess.check_output(['docker', *args], text=True, timeout=30).strip()


def workspace(name):
    require(re.fullmatch(r'[a-z0-9][a-z0-9-]{1,70}', name), 'invalid release name')
    base = Path('/var/tmp') if name in LEGACY else ROOT
    p = base / ('nori-' + name)
    require(p.resolve() == p and p.is_dir() and p.stat().st_uid == 0 and not p.stat().st_mode & 0o022, 'unsafe build directory')
    return p


def successful(name):
    app = workspace(name) / 'app'
    release = RELEASES / name
    require(release.resolve() == release, 'release path changed')
    require(all((release / f).read_text().strip() == '0' for f in ['build.exit', 'rollout.exit']), 'incomplete release')
    require('finalized' in (release / 'rollout.log').read_text().splitlines(), 'rollout incomplete')
    assets = (release / 'assets').read_text().splitlines()
    require(assets and len(assets) == (release / 'post.log').read_text().count('Public asset verified'), 'asset checks incomplete')
    image = (release / 'verified').read_text().strip()
    require(docker('image', 'inspect', 'norivideo:' + name, '-f', '{{.Id}}') == image, 'release tag changed')
    require((app / 'payload/.next/BUILD_ID').is_file() and (app / 'node_modules').is_dir(), 'missing build')
    return image


def rotation(history, name):
    require(len(history) == KEEP and len(set(history)) == KEEP, 'invalid retention state')
    require(name not in history[1:], 'rollback must not advance retention')
    return history if history[0] == name else [name, *history]


def targets(name):
    app = workspace(name) / 'app'
    result = []
    for rel in ('node_modules', 'payload/.next/cache'):
        p = app / rel
        require(p.resolve() == p, 'refusing symlink')
        if p.exists():
            require(p.is_dir() and p.stat().st_dev == app.stat().st_dev, 'unexpected filesystem')
            result.append(p)
    return result


def idle(directory):
    require(not Path('/opt/lanmiao-maintenance/offline').exists(), 'maintenance in progress')
    require('running' not in docker('buildx', 'history', 'ls', '--format', '{{.Status}}').lower(), 'active build')
    refs = [Path(line.split()[4]) for line in Path('/proc/self/mountinfo').read_text().splitlines()]
    for container in json.loads(docker('inspect', *docker('ps', '-aq').split())):
        refs.extend(Path(m['Source']).resolve() for m in container['Mounts'])
    for proc in Path('/proc').glob('[0-9]*'):
        try:
            cmd = (proc / 'cmdline').read_bytes().replace(b'\0', b' ')
            require(not re.search(rb'(?:^|[ /])(prepare|build|rollout|release)\.sh |\bnext build\b|\bdocker build\b', cmd), 'deployment in progress')
            for f in [proc / 'cwd', *(proc / 'fd').iterdir()]:
                try:
                    refs.append(f.readlink())
                except FileNotFoundError:
                    pass
        except (FileNotFoundError, ProcessLookupError):
            pass
    require(not any(r == directory or directory in r.parents for r in refs), 'directory mounted or busy')


def accept(name, apply):
    state = ROOT / 'retained.json'
    history = json.loads(state.read_text())
    versions = rotation(history, name)
    images = [successful(v) for v in versions]
    require(len(set(images)) == len(images), 'duplicate image')
    for current, previous in zip(versions, images[1:]):
        require(docker('image', 'inspect', 'norivideo:before-' + current, '-f', '{{.Id}}') == previous, 'release chain mismatch')
    live = docker('inspect', '-f', '{{.Image}} {{.State.Health.Status}}', 'nori-app', 'norivideo-admin-1')
    require(live.splitlines() == [images[0] + ' healthy'] * 2, 'live release mismatch')
    old = versions[KEEP:]
    paths = [p for v in old for p in targets(v)]
    print('protected', *versions[:KEEP], 'eligible', *paths, flush=True)
    if not apply or not old:
        return
    require(shutil.rmtree.avoids_symlink_attacks, 'unsafe rmtree')
    idle(workspace(old[0]))
    tmp = ROOT / 'retained.next'
    tmp.write_text(json.dumps(versions[:KEEP]) + '\n')
    # Commit protection first. Interrupted cleanup can leave extra files, never a missing retained build.
    tmp.replace(state)
    for p in paths:
        shutil.rmtree(p)
        syslog.syslog(syslog.LOG_NOTICE, 'removed retired build files ' + str(p))


def severity(percent):
    return 'critical' if percent >= 90 else 'warning' if percent >= 80 else 'normal'


def protected():
    versions = json.loads((ROOT / 'retained.json').read_text())
    require(isinstance(versions, list) and len(versions) == KEEP and len(set(versions)) == KEEP, 'invalid retention state')
    images = [successful(v) for v in versions]
    live = docker('inspect', '-f', '{{.Image}} {{.State.Health.Status}}', 'nori-app', 'norivideo-admin-1')
    require(live.splitlines() == [images[0] + ' healthy'] * 2, 'unaccepted release or rollback')
    for current, previous in zip(versions, images[1:]):
        require(docker('image', 'inspect', 'norivideo:before-' + current, '-f', '{{.Id}}') == previous, 'broken rollback chain')
    return versions


def watch():
    healthy = True
    for mount in ['/', '/data']:
        try:
            if mount == '/data':
                require(os.path.ismount(mount) and os.stat(mount).st_dev != os.stat('/').st_dev, 'missing independent data mount')
            _, used, free = shutil.disk_usage(mount)
            require(used + free > 0, 'no usable capacity')
        except (OSError, RuntimeError) as exc:
            syslog.syslog(syslog.LOG_CRIT, f'{mount} unavailable: {exc}')
            healthy = False
            continue
        percent = (100 * used + used + free - 1) // (used + free)
        level = severity(percent)
        message = f'{mount} {level} {percent}% free={free // 2**20}MiB'
        print(message)
        if level != 'normal':
            syslog.syslog(syslog.LOG_CRIT if level == 'critical' else syslog.LOG_WARNING, message)
    return healthy


if __name__ == '__main__':
    os.umask(0o077)
    syslog.openlog('norivideo-build-space')
    if sys.argv[1:] == ['watch']:
        sys.exit(0 if watch() else 1)
    require(os.path.ismount('/data') and ROOT.resolve() == ROOT and ROOT.is_dir(), 'data mount unavailable')
    require(ROOT.stat().st_uid == 0 and ROOT.stat().st_mode & 0o077 == 0, 'build root must be private')
    # The maintenance caller holds the common lock throughout its cleanup.
    if sys.argv[1:] == ['protected']:
        print(*protected(), sep='\n')
        sys.exit(0)
    with open('/run/norivideo-cleanup.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        command, name = sys.argv[1:]
        if command == 'prior':
            require(json.loads((ROOT / 'retained.json').read_text())[0] == name, 'unexpected predecessor')
            successful(name)
            print(workspace(name) / 'app')
        elif command in ('plan', 'accept'):
            accept(name, command == 'accept')
        else:
            sys.exit('expected watch, prior, plan or accept')
