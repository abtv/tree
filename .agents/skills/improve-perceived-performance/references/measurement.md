# Measurement guide

## Baseline

Use a production-like build in a visible foreground window for Electron measurements. Record the revision and diff, reproducible fixture, action sequence, platform, relevant versions, refresh rate, scale, viewport, power and background load, and instrumentation. Keep them comparable. Separate cold launch and first use from warmed interactions.

A key that arrives after an idle interval can run several times slower than the same key in a burst, because the processor has left its fast state. A busy thread, a profiler or a wide trace keeps the processor fast and hides the effect. To measure such a key, send it from the test driver's own process after an idle interval and compare the same build before and after. Measure bursts separately.

Vary workload shape as needed, including depth, width, wrapping, mounted versus expanded rows, history and background saves. Assert real input delivery, focus, selection and document results. A store call or synthetic DOM event cannot establish native keyboard responsiveness. Record burst delivery and backlog. Waiting for each action to settle can hide overload.

Define the endpoints before measuring. Distinguish input arrival, first meaningful feedback, stable correct state and deferred completion. Separate queueing, processing and presentation where observable. Report sample counts, typical and tail latency, stalls and relevant incorrect intermediate states. A handful of samples cannot establish a reliable 95th percentile.

## Select evidence for the unresolved question

Start with lightweight observations. Capture a targeted trace only when it can distinguish competing causes.

| Question | Evidence and limits |
| --- | --- |
| Where does latency accumulate? | Event timing and marks. Check clock origins, API support and actual input coverage. Handler marks miss earlier queueing. Web latency thresholds do not set desktop acceptance criteria. |
| Which updates do work? | React profiling or subscription counts. Confirm without profiling overhead or development Strict Mode. Rendering work does not measure presentation. |
| Which process causes a stall? | Chromium or Electron tracing for script, garbage collection, layout, rasterization, compositor, IPC and main-process delays. Correlate clocks or request identities. |
| Did feedback remain correct? | Real renderer frame sequences with focus, selection and geometry. Inspect at normal speed and frame by frame. Slow capture can miss a brief jump. |
| Does repeated use retain memory? | Compare allocations, post-collection retention and process memory. Separate transient peaks and caches. Forced collection changes the workload. |

One or two `requestAnimationFrame` callbacks measure scheduling. They cannot prove when correct pixels appeared. Judge intervals against the actual display rate. A final screenshot or average frame rate can hide a jump. Follow the first correct frame through delayed effects, saves, font and image loading, row remounts and subsequent input.

## Find wrong frames

Tests that check the settled state miss a frame that is wrong only briefly. To find one, record the painted frames around an action and compare each with the frame before the action and the settled frame after it. Content that matches neither is a lead. Confirm it by eye, because a normal intermediate state looks the same to the comparison.

Capture one action at a time. A typed word or a chain of commands paints a correct result for each step, and those results look like flicker when only the first and last frames are compared. Capture bursts separately. First run the probe on a known defect or a deliberate change to prove that it detects one.

Prefer surfaces and states that no capture has covered yet over repeats of clean ones. Vary wrapping, links, selection direction, pointer and keyboard entry, theme and window width.

## Compare candidates

Change one causal factor at a time. Interleave baseline and candidate runs or reverse their order when drift matters. Keep heavy captures separate and check probe overhead. Report absolute differences, variation and outliers. Repeat a small gain in a later separate set of runs before reporting it, because two runs on each side can differ by chance. A diagnostic that disables behavior can isolate cost but cannot be the shipped fix. Recheck anomalous cases and compare the combined result against the original baseline.
