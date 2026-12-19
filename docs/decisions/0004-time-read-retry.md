# 0004 | Retry a timed-out TCP time read on a fresh connection

Accepted for CMD_GET_TIME if TCP is used, 2026-12-18.

After an attempt times out, retire the old session and close its connection. Establish a fresh session before sending the read again. Keep the old receive buffer and callbacks isolated from the new attempt.

Failing immediately leaves recovery to the caller. Reusing the connection saves setup time but depends on unverified reply correlation. Reconnecting costs time and gives the retry a separate TCP stream. The returned clock value describes the successful attempt.

This decision covers timeouts only. Retry count and deadline allocation remain open. Revisit if hardware shows reliable correlation or rejects rapid reconnection.

Offline test for milestone 3 — Delay the first reply past its attempt deadline. Deliver it through the old session after the retry starts. Only the fresh session's reply may settle the read.
