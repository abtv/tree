# State audit follow-ups

Status: In progress

The owner authorized all five reproduced defects from the December 1 audit for correction and commit. Each row is one working task. The unverified browser folder-picker error was outside the accepted list. The batch ends with owner acceptance and confirmation that no tasks remain.

| Task | Implementation and acceptance | Status |
| --- | --- | --- |
| Browser save status | Browser services and attachment-size enrichment. Reading image dimensions in saved notes permits closing without a warning or a write. Pending edits and intervening writes remain protected through Undo. | Delivered |
| Scroll autosave | Editor save scheduler. Scrolling while a failed attachment cleanup awaits retry schedules the ordinary idle save and cleanup in order. | In progress |
| Command panel | A new panel accepts input during a history write. Late history keeps the user's selection. Repeated pin commands respect the latest choice. Normal quit drains queued command history before closing. | In progress |
| Desktop archive picker | Main-process notes archive controller. Reloading the renderer retires its pending file choice. A late selection releases the panel and update installation becomes available again. | In progress |
| Keyword view | Editor store. Opening a keyword captures the selected Tree row position for saves, including a subsequent change of keyword or opening Agenda. | In progress |

Use focused failing regressions before correction, then High Risk functional validation across the batch, including the full Chromium suite. Use real Chrome for closing with a legacy image and Electron for menu availability after a late picker. Compare command-panel interactions with the current keyboard and history requirements. Review and verify the combined code before committing the five logical changes. No product or architecture decision is outstanding. When all five land, the next action is owner acceptance.
