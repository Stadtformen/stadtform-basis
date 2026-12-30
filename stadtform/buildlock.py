"""One large city export per local user, shared by independent checkouts."""
from contextlib import contextmanager
import os
from pathlib import Path
import sys


@contextmanager
def exclusive_build(path=None):
    if sys.platform != 'linux':
        yield
        return
    import fcntl

    path = Path(path or f'/tmp/stadtraum-3d-{os.getuid()}.lock')
    # A caller using "flock FILE command" already owns the lock. Reuse its
    # open file description, otherwise waiting for our own parent deadlocks.
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        info = os.fstat(fd)
        if info.st_uid != os.getuid():
            raise PermissionError(path)
        for entry in Path('/proc/self/fd').iterdir():
            other = int(entry.name)
            if other == fd:
                continue
            try:
                if os.get_inheritable(other) and os.path.samestat(info, os.fstat(other)):
                    fcntl.flock(other, fcntl.LOCK_EX)
                    break
            except OSError:
                continue
        else:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                print('Warte auf den laufenden Stadtmodell-Export oder Test …', file=sys.stderr, flush=True)
                fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)
