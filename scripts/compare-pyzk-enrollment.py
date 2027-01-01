"""Disconnected pyzk 0.9 timing comparison. The only input is the synthetic lab fixture."""
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase

from zk import base


class Recorder:
    tcp = True
    verbose = False
    _ZK__timeout = 5

    def __init__(self, chunks):
        self._ZK__sock = self
        self.chunks = list(chunks)
        self.starts = []
        self.acks = 0
        self.actions = []

    def recv(self, limit):
        if not self.chunks:
            raise TimeoutError("synthetic input exhausted")
        data = self.chunks.pop(0)
        if len(data) > limit:
            raise AssertionError("fixture exceeds requested read")
        return data

    def settimeout(self, seconds):
        self.actions.append(("timeout", seconds))

    def _ZK__send_command(self, command, data):
        self.starts.append((command, data))
        return {"status": True}

    def _ZK__ack_ok(self):
        self.acks += 1

    def reg_event(self, mask):
        self.actions.append(("mask", mask))

    def cancel_capture(self):
        self.actions.append("cancel")

    def verify_user(self):
        self.actions.append("verify")


def compare_selection(check):
    # Stop at the command boundary. No capture, traffic or synthetic result.
    class StartRecorded(Exception):
        pass

    class Selection(Recorder):
        lookups = 0

        def get_users(self):
            self.lookups += 1
            return [SimpleNamespace(uid=42, user_id="000007"), SimpleNamespace(uid=42, user_id="8")]

        def _ZK__send_command(self, command, data):
            super()._ZK__send_command(command, data)
            raise StartRecorded

    tcp_pin = b"000007".ljust(24, b"\x00") + bytes([2, 1])
    numeric = bytes([7, 0, 0, 0, 2])
    for name, tcp, uid, pin, reads, expected in [
        ("first duplicate UID", True, 42, "", 1, tcp_pin),
        ("explicit PIN without matching UID", True, 99, "000007", 0, tcp_pin),
        ("missing UID", True, 99, "", 1, None),
        ("UDP padded", False, 42, "000007", 0, numeric),
        ("UDP unpadded", False, 42, "7", 0, numeric),
    ]:
        peer = Selection([])
        peer.tcp = tcp
        if expected is None:
            check.assertIs(base.ZK.enroll_user(peer, uid=uid, user_id=pin, temp_id=2), False)
            check.assertEqual(peer.starts, [])
            check.assertEqual(peer.actions, [])
        else:
            with check.assertRaises(StartRecorded):
                base.ZK.enroll_user(peer, uid=uid, user_id=pin, temp_id=2)
            check.assertEqual(peer.starts, [(61, expected)])
        check.assertEqual(peer.lookups, reads)
        print(f"{name}: lookups={reads}, start={bool(peer.starts)}")


def compare():
    check = TestCase()
    check.assertEqual(version("pyzk"), "0.9")
    check.assertEqual(sha256(Path(base.__file__).read_bytes()).hexdigest(),
                      "5147ae5de5b6b1366a39057aceecba35a04cafce92d61faef954ff36822de656")
    compare_selection(check)
    path = Path(__file__).resolve().parents[1] / "lab" / "enrollment-frames.txt"
    frames = {name: bytes.fromhex(data) for name, data in
              (line.split() for line in path.read_bytes().decode("ascii").splitlines())}
    progress = [frames["touch"], frames["score"]] * 3
    normal = progress + [frames["success"]]
    cases = [
        ("one frame per read", normal),
        ("joined progress", [b"".join(progress)] + normal[-1:]),
        ("all joined", [b"".join(normal)]),
        ("split score", [normal[0], normal[1][:-1], normal[1][-1:]] + normal[2:]),
        ("failure", progress + [frames["failure"]]),
        ("other slot", progress + [frames["other-slot"]]),
        ("lost result", progress),
    ]
    expected = [
        (True, 7, True), ("input exhausted", 2, False), ("input exhausted", 1, False),
        ("input exhausted", 8, False), (False, 7, True), (True, 7, True), ("input exhausted", 6, False),
    ]
    for (name, chunks), reference in zip(cases, expected, strict=True):
        peer = Recorder(chunks)
        try:
            outcome = base.ZK.enroll_user(peer, uid=42, user_id="000007", temp_id=2)
        except TimeoutError:
            outcome = "input exhausted"
        check.assertEqual(peer.starts, [(61, b"000007".ljust(24, b"\x00") + bytes([2, 1]))])
        restored = peer.actions[-4:] == [("timeout", 5), ("mask", 0), "cancel", "verify"]
        check.assertEqual((outcome, peer.acks, restored), reference, name)
        print(f"{name}: result={outcome}, acks={peer.acks}, cleanup={restored}")


if __name__ == "__main__":
    compare()
