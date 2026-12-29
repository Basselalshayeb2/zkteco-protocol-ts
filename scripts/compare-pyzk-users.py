"""Optional E036 comparison with an installed pyzk 0.9. Synthetic data only.

Run with Python 3.10. No ZK instance or connection is created. The recorder
provides the command and dataset interfaces used by pyzk's unbound methods.
"""
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path
from unittest import TestCase

from zk import base, user
from zk.exception import ZKErrorResponse


class Recorder:
    encoding = "utf-8"
    verbose = False
    user_packet_size = 72
    users = 1
    next_uid = 1
    next_user_id = "1"
    refresh_data = base.ZK.refresh_data

    def __init__(self, fail=None):
        self.fail = fail
        self.commands = []

    def _ZK__send_command(self, command, data=b"", *_):
        self.commands.append((command, data))
        return {"status": command != self.fail}

    def read_sizes(self):
        pass

    def read_with_buffer(self, *_):
        data = len(self.row).to_bytes(4, "little") + self.row
        return data, len(data)


def compare():
    check = TestCase()
    check.assertEqual(version("pyzk"), "0.9")
    for module, digest in [
        (base, "5147ae5de5b6b1366a39057aceecba35a04cafce92d61faef954ff36822de656"),
        (user, "810af32dd895d520b76bc8c02999645b739621b265c2b5a698663f3267ba824e"),
    ]:
        check.assertEqual(sha256(Path(module.__file__).read_bytes()).hexdigest(), digest)

    fields = dict(uid=4660, name="Demo", user_id="000007", privilege=0)
    for group in ("", "1", "7", "12"):
        peer = Recorder()
        base.ZK.set_user(peer, group_id=group, **fields)
        check.assertEqual([code for code, _ in peer.commands], [8, 1013])
        check.assertEqual(peer.commands[1][1], b"")
        row = peer.commands[0][1]
        check.assertEqual(len(row), 72)
        check.assertEqual(row[39], 0)
        check.assertEqual(row[40:48], group.encode("ascii").ljust(8, b"\x00"))
        if not group:
            check.assertEqual(sha256(row).hexdigest(),
                              "d6cd306794199040ad0f1fa78391ef8162b387ad4a2a8865dde604caa6c052bc")
        tagged = user.User(**fields, group_id=group).repack73()
        check.assertEqual(tagged[0], 2)
        check.assertEqual(tagged[1:], row[:39] + bytes([1]) + row[40:])
        for byte in (0, 1, 7):
            peer.row = row[:39] + bytes([byte]) + row[40:]
            [decoded] = base.ZK.get_users(peer)
            check.assertEqual(decoded.group_id, group)
        print(f"group={group!r} direct[39]=0 tagged row[39]=1 bytes[40:48]={row[40:48].hex()}")

    for failure, expected in [(8, [8]), (1013, [8, 1013])]:
        peer = Recorder(failure)
        with check.assertRaises(ZKErrorResponse):
            base.ZK.set_user(peer, **fields)
        check.assertEqual([code for code, _ in peer.commands], expected)
    print("Both refusal cases matched without replay.")


if __name__ == "__main__":
    compare()
