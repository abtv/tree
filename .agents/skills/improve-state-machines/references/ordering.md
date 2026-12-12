# Ordering and recovery

Use a short trace or transition table where it makes an interleaving easier to verify.

- Across an `await`, callback, timer, subscription, React commit or process message, what can change before work resumes? Can a synchronous subscriber reenter the transition before publication finishes?
- If request B replaces A, what proves a completion belongs to the active request, document and owner? Trace both the producer and consumer. Check stale success and stale failure.
- Does cancellation stop an effect, hide its result or release its resources? Check cancellation followed by completion, a retry followed by the first reply, and disposal during work when reachable.
- Does duplicate delivery cause a second write, release or notification? Inspect guards, serialization and acknowledgement order. Identify the externally visible state if a process exits between the effect and its acknowledgement.
- Can independent operations legitimately overlap? Keep them independent unless a concrete invariant couples them. A named phase alone cannot guarantee atomicity, idempotence or crash recovery.

For each credible failure identify the shortest triggering sequence and observable assertion. Check whether the existing owner already prevents it before proposing new state.
