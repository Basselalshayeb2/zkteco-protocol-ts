# 0036. Exercise the enrollment coordinator on a disposable peer

Accepted for offline experiments, 2027-01-01.

Connect the existing coordinator to the pinned simulator through a test-only adapter. Send the 26-byte start only for an unambiguous exact target, independently empty slot and settled storage. Set the last byte to zero because omission permits replacement in this engine. Keep raw comparison probes separate.

The simulator cannot supply an attributed network completion. Deriving success from its save callback would use storage as both the claimed result and the check on that result. Instead, test silence and independently replay checked synthetic packets. Record the observed slot even when the outcome is uncertain. Keep a second attempt blocked.

[The comparison](../EVIDENCE.md#e061--coordinated-enrollment-with-a-simulator-store--2027-01-01) supports a lab workflow. A hardware adapter still needs evidence for start format, event attribution, mode and mask restoration, exclusion of other writers, slot visibility without template data and outstanding saves. Revisit when each is observable on a designated test model.
