# 0035. Limit voice playback to one explicitly indexed request

Accepted for offline testing, 2027-01-01.

The [manual and disconnected comparison](../EVIDENCE.md#e060--indexed-voice-requests--2027-01-01) leave multiple command formats possible. Require a caller-selected `index32le` variant, an integer in 0–55 and a separate constructor opt-in. The range bounds our experiment to the list in pyzk. No phrase, language or availability follows from the index.

An acknowledgement cannot establish that someone heard a prompt. Report command status only. After an uncertain dispatch discard the session and refuse more prompts on that client. Retrying could play twice. Applications must retain that uncertainty across clients and restarts.

We considered probing formats automatically and supplying named phrases. Both would assume hardware details the simulator cannot verify. Keep chip addresses and raw payloads out of this API. Revisit after a designated device test records firmware, independently confirmed format, requested index and a human observation.
