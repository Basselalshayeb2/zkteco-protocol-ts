# 0005 | Require exactly four bytes for a device-time response payload

Accepted for the first time read, 2026-12-19.

Pass the entire data portion of a complete GET_TIME success reply to the core time decoder. Reject any length other than four bytes before decoding. A partial TCP frame still belongs in the session buffer. Bytes belonging to a subsequent frame stay outside this payload.

Reading only the first four bytes, as pyzk does, could tolerate undocumented extensions but would also hide an incorrect payload boundary. Strict decoding makes that mismatch visible. It may reject a legitimate firmware variant. Revisit when evidence identifies such a layout and explains the extra bytes.

Calendar validity remains separate under [decision 0002](0002-device-time-fields.md). See [E003](../EVIDENCE.md#e003--time-payload-length--2026-12-19) for the offline comparison.
