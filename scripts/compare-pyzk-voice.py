"""Observe command construction in pyzk 0.9 without constructing a device or a socket."""
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path
from unittest import TestCase

from zk import base, const


class Recorder:
    def __init__(self, status):
        self.status = status
        self.commands = []

    def _ZK__send_command(self, command, data):
        self.commands.append((command, data))
        return {"status": self.status}


def compare():
    check = TestCase()
    check.assertEqual(version("pyzk"), "0.9")
    check.assertEqual(sha256(Path(base.__file__).read_bytes()).hexdigest(),
                      "5147ae5de5b6b1366a39057aceecba35a04cafce92d61faef954ff36822de656")
    check.assertEqual(sha256(Path(const.__file__).read_bytes()).hexdigest(),
                      "86b00976d95f91286e9d69c42c5aa4013b367d7302320403e6ea32d11885c3ee")
    # The last value distinguishes byte order only. It is never transmitted.
    for index, expected in [(0, "00000000"), (10, "0a000000"), (55, "37000000"), (0x12345678, "78563412")]:
        for status in [True, False]:
            peer = Recorder(status)
            check.assertIs(base.ZK.test_voice(peer, index), status)
            check.assertEqual(peer.commands, [(1017, bytes.fromhex(expected))])
        print(f"index={index} data={expected} both statuses observed")


if __name__ == "__main__":
    compare()
