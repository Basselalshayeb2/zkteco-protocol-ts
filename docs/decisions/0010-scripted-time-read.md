# 0010 | Match one time reply under a fixed deadline

Accepted for the offline peer, 2026-12-19.

Start with one time read on an assumed established TCP session. The driver supplies the final IDs, sends the request once and passes monotonic timestamps to the attempt. During silence it must call `tick` at the deadline. The attempt checks the same absolute deadline on data and disconnect. At equality the timeout wins, even if a timer callback is late. Restarting a timer on each chunk could let unrelated traffic keep a read pending indefinitely.

Check framing and checksum before using the IDs. For this simulation, assume the device echoes both IDs. Skip other IDs and code 500 within the supported packet size. Waiting for the first successful acknowledgement regardless of IDs could return an earlier read's data. Failing immediately on a valid unrelated packet could discard the matching reply that follows it.

For matching IDs, accept code 2000 only with four data bytes. Treat 2001 as rejection and report other unexpected codes separately. Keep the raw calendar fields. Stop at the first terminal outcome and leave subsequent bytes with the driver. Copy at most one frame into the 20-byte receive buffer.

This models one attempt. The driver still owns real scheduling, connection disposal and retries. The synthetic code 500 example tests exclusion only. Revisit correlation, packet limits and event routing with firmware evidence before claiming hardware or live-event support.
