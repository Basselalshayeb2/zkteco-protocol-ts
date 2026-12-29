# Source guide

GitHub file links pin revisions resolved on 2026-12-18. Record a new revision when updating evidence.

## First reading session

1. [ZKSoftware Communication Protocol Manual, dated 2006-12-01](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD). Third-party copy. Check packet fields, reply numbering, checksum and time commands. Record page numbers when confirmed. If access is limited, leave the manual column open.
2. [Community TFT scope](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/README.md), [packet structure](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md) and [terminal operations, Device Time → Get Time](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/terminal.md). Trace the request, acknowledgement and payload separately.
3. [pyzk command definitions](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/const.py) and [implementation](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py). Start with get_time and __decode_time. Follow __send_command back to packet construction and response handling. Check the installed version separately.
4. [Starter evidence](EVIDENCE.md). Work through the examples by hand.

## Later milestones

| Topic | Community notes | Python comparison |
| --- | --- | --- |
| Bulk transfers | [Extended data](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/ex_data.md) | [base.py](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py) |
| User identity | [Users](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md) | [user.py](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/user.py) |
| Attendance history | [Records](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-record.md) | [attendance.py](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/attendance.py) |
| Live events | [Real-time exchanges](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md) | [live_capture in base.py](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py) |
| Enrollment | [User procedures](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md) | [finger.py](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/finger.py) and enroll_user in base.py |

[pyzk license](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/LICENSE) and [additional license file](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/LICENSE.txt) belong in the provenance review. Link to sources and write independent code and explanations. Review terms before incorporating third-party material. This project's [MIT license](../LICENSE) covers its own code.

## Group and refresh comparison

[E036](EVIDENCE.md#e036--group-byte-and-refresh--2026-12-28) compares the 2006 structure, the F19 record table and the [Standalone SDK Development Manual 2.2 Rev. A.3](https://www.scribd.com/document/873502124/ZKTeco-Standalone). Use the [optional disconnected Python comparison](../scripts/compare-pyzk-users.py) to distinguish pyzk 0.9's direct and tagged layouts. The comparison is outside the npm package.

## Vendor SDK interface

[ZKTeco Standalone SDK 6.2.4.11](https://github.com/ZKTeco/Standalone-SDK/tree/5d490fea35a9f8548feb7c739a10e86bc8ce8944) contains a 32-bit Windows ActiveX type library. Use [E034](EVIDENCE.md#e034--vendor-sdk-interface--2026-12-24) to compare numeric and text identifiers, user settings and enrollment events. The type declarations describe the application interface. Packet formats and device behavior need separate evidence. No vendor binaries are required by this project.

## Engineering references

- [Node networking](https://nodejs.org/api/net.html), [datagrams](https://nodejs.org/api/dgram.html), [buffers](https://nodejs.org/api/buffer.html) and [test runner](https://nodejs.org/api/test.html). Check the chosen runtime version when scaffolding.
- [TypeScript strict settings](https://www.typescriptlang.org/tsconfig/strict.html) and [Node package entry points](https://nodejs.org/api/packages.html).
- [TCP](https://www.rfc-editor.org/rfc/rfc9293.html) and [UDP](https://www.rfc-editor.org/rfc/rfc768.html) transport semantics.
- API comparisons checked 2026-12-19. [zklib-ts](https://github.com/guspaz0/zklib-ts/blob/00715aa3e5d8efbbaa8c9ea779c9e0402a29222a/README.md#L40-L85) shows attendance and enrollment calls. [node-zklib](https://github.com/caobo171/node-zklib/blob/bd9788bf05a6a10ae1b4f5cd33b8414cd6ec0aa8/README.md#L56-L106) describes TCP preference, UDP fallback and record variants. A transport choice alone cannot establish the row layout for an untested device. We require explicit layouts and do not switch transports after connection failure.
