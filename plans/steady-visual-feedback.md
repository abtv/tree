# Steady visual feedback

Status: Awaiting owner acceptance

On 2026-12-27 the owner asked for one autonomous session, of three to seven hours, on perceived performance: a light and fast feel without small slowdowns, blinks or visual artifacts. Local commits were allowed, a push was not. Code was to stay as it is where the gain would not justify its maintenance. The session started from `e9a0b289` and ended with `37b4c2cd`.

**Next task.** Owner acceptance. Confirm the result and that no tasks remain from this review.

## Method

The test document followed the owner's description: 1,200 nodes, up to 30 under one parent, texts up to 400 characters with links, and 200 image references that shared eight different pictures. Probes in real Electron recorded painted frames and compared each one with the frames before and after an action. They covered about 200 single actions with the keyboard and pointer in standard and Vim editing, and about 15 random walks. The probes were temporary and are not in the repository.

## Fixed

| Commit | Defect in the painted frames |
| --- | --- |
| `9e3f269b`, `aa271a7b` | Changing between Dark and Gray or White showed one frame of mixed colors, also with Search open. |
| `c895f0ed`, `e0926543` | The active line was missing at the end of a wrapped linked note. It followed a Vim motion or a click one frame late. |
| `ed828985` | At wrapped lines and in Visual mode the active line could stay on the wrong display line until the next caret move. |
| `d948be5f`, `62085e36` | The first Visual selection was invisible for one frame. A fully selected link stayed highlighted for one frame after Escape. |
| `c67840db` | Move to… collapsed and grew again on every typed letter. A toolbar label appeared over the panel that its button had opened. |
| `37b4c2cd` | A selection dragged in Normal mode started with one frame in the dark colors of the block caret. |

`d6d929c9` only makes the performance fixture wait for a visible window.

## Left unchanged

- **Speed of actions.** The final picture appeared a median 11–16 ms after an action. Typing took 6–8 ms and Search typing 9–29 ms. The window appeared 320–360 ms after launch. Idle CPU matched an empty Electron application.
- **Images.** A first-seen image fills its reserved box one or two frames after the text, and Search thumbnails follow 5–15 ms after theirs. Nothing moves. The 512 MB cache stays, because no measurement justified a larger one, smaller previews or a dynamic size.
- **Theme change.** The letter under the Normal block and the empty Archive icon still settle one frame later.
- **Row action button.** After a scroll the macOS overlay scroll bar covers the right half of the button until it fades. Moving the button is a layout decision.

## Cost

Three runs of `mixed-row-motion.spec.ts` before the session's changes and six after them, on the same Mac, gave 8.8–9.0 and 7.8–8.9 ms of process CPU per held key in the wide window. The combined edit, Search and motion scenario took 781–838 and 828–852 ms. The ranges overlap, and an increase of up to about 3% cannot be excluded.

## Limits

- The application closed twice with SIGBUS while a probe was capturing frames. Later runs did not reproduce it, neither with capture nor in 30,000 steps without it. The cause is unknown. macOS crash reports from 03:42 and 04:11 on 2026-12-27 may show it.
- Three native focus tests in `selection-interruptions.spec.ts` could not run, because no window takes the focus while the owner is away. They failed the same way without the first change of this session. A switch to another application and back was not checked for the active line.
- A real change of the macOS appearance was not checked. Nobody watched the transitions on a screen.
- The last two commits had unit, browser and Electron checks and an independent review. The product verifier covered the active line and the Visual selection, not Move to…, the toolbar labels or the pointer selection.

## Owner check

Move with Vim keys and clicks inside a long note. Try `v w`, `v $` and Escape on a note with links. Drag a selection in Normal mode. Change the theme with Search open. Type in Move to… in standard editing. Run `npm run test:e2e -- --config=config/testing/playwright.system.config.ts` once at the Mac for the three focus tests.
