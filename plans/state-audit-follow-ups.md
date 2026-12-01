# State audit follow-ups

Status: Awaiting owner acceptance

The owner authorized all five reproduced defects from the December 1 audit for correction and commit. Each row is one working task. The unverified browser folder-picker error was outside the accepted list. The batch ends with owner acceptance and confirmation that no tasks remain.

| Task | Implementation and acceptance | Status |
| --- | --- | --- |
| Browser save status | Browser services and attachment-size enrichment. Reading image dimensions in saved notes permits closing without a warning or a write. Pending edits and intervening writes remain protected through Undo. | Delivered |
| Scroll autosave | Editor save scheduler. Scrolling while a failed attachment cleanup awaits retry schedules the ordinary idle save and cleanup in order. | Delivered |
| Command panel | A new panel accepts input during a history write. Late history keeps the user's selection. Repeated pin commands respect the latest choice. Normal quit drains queued command history before closing. | Delivered |
| Desktop archive picker | Main-process notes archive controller. Reloading the renderer retires its pending file choice. A late selection releases the panel and update installation becomes available again. | Delivered |
| Keyword view | Editor store. Opening a keyword captures the selected Tree row position for saves, including a subsequent change of keyword or opening Agenda. | Delivered |

All five changes have completed functional validation, independent code review and product verification. The next step is owner acceptance and confirmation that no tasks remain.
