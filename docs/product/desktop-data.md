# Notes Archive, Export and Import

## 24. Notes Archive

### 24.2 Archive Format

A notes archive is an independent copy of the notes in one file. Export Notes… writes it and Import Notes… reads it (§25). Nothing in §24 sends notes over the network. Notes leave the data directory only as a file that the user chose.

Export writes one ZIP file with the layout of the desktop data directory.

* `document.json` is the first entry. It holds the saved notes in the document schema as compact JSON, compressed with Deflate. Export omits Archive (§27.6).
* Available, usable images referenced by the live notes follow as `attachments/<id>.png`, in ascending order of attachment ID, stored without further compression (§24.3).
* The archive contains no other entries, no directory entries and no preferences.

Extracting an archive produces a folder that the desktop application opens as its data directory.

An archive holds at most 65,535 entries (`document.json` and 65,534 images). `document.json` is at most 256 MiB, each image at most 25 MiB (the attachment limit of §17), and the complete ZIP file at most 2,147,483,647 bytes. Import applies the same byte limit to the sum of the uncompressed entry sizes. Archives never use ZIP64 records.

Archives written by the former browser version of Tree have the same format and import like any other archive.

### 24.3 Export

Export includes the live notes and the images they reference. It excludes unreferenced images and images used only by deleted subtrees (§27.6). Export never changes the stored notes.

**Before sharing a ZIP**, check `document.json` for `document.agendaDays` if the notes came from a version with Agenda. Until the next ordinary save (§16.1.3), the ZIP can contain Agenda text that Tree no longer displays. Export omits images used only by Agenda. Opening a document without making changes does not rewrite it ([ADR 0040](../decisions/0040-remove-agenda.md#consequences)).

Export runs in the background, and editing remains available. Changes made after the export started are not part of the archive.

While it runs, an activity in the bottom status bar shows `Exporting Notes…`, then `Exporting Notes… 3 of 120 images`, with a **Cancel** button. Cancel stops the export immediately, closes the activity and produces no file.

On success the bottom status bar shows `Exported “Tree Notes 2026-10-20.zip”.` without an **OK** button and closes after five seconds.

Export skips a referenced image if it is missing, empty, above the attachment limits or cannot be decoded as a valid PNG (§17). The note and its image reference stay in the archive. The result adds `1 image could not be found and was not included.` (or the count of such images), and the panel stays until **OK**. Opening the notes shows the image error described in §16.1.

Export produces no file and leaves the notes unchanged when:

* pending edits cannot be saved: `Export failed. Your latest changes could not be saved: <reason>`;
* there is no saved document: `Export failed. There are no saved notes to export.`;
* the stored document is invalid: `Export failed. The saved notes are invalid, so they cannot be exported.`;
* the image count, document size or finished ZIP size exceeds the corresponding limit in §24.2: `Export failed. Your notes have too many images to export as one archive.`, `Export failed. Your notes are too large to export as one archive.` or `Export failed. Your notes and images are too large to export as one archive.`;
* the stored notes cannot be read: `Export failed. The notes could not be read: <reason>`;
* the background export cannot start or stops for another reason: `Export failed. The export stopped unexpectedly.`

A failure activity stays until **OK**. It remains visible alongside the save-failure message of §16.2 in the bottom status bar.

**Known limitation.** Export checks the finished ZIP size. Import also checks the sum of the uncompressed entry sizes (§24.2). Export can therefore produce a ZIP that Tree cannot import if only the compressed archive fits.

### 24.4 Import

Import checks the chosen archive in the background while editing remains available. The panel of §24.3 shows `Importing Notes…`, then `Importing Notes… 3 of 120 images`, with **Cancel**.

Import identifies entries by name and accepts them in any order (§24.2). Tree checks the ZIP structure and the central directory for every entry, including images that the document does not reference.

* The ZIP end record is the last part of the file. Comments, extra fields, ZIP64 records, split archives and encryption reject the archive.
* Each entry is Stored or Deflate and named exactly `document.json` or `attachments/<id>.png`, without a byte-order mark. The ID has at most 251 characters (the file-name limit of the desktop data directory) and uses only letters, digits, underscores and hyphens.
* Any other name rejects the archive, as do directory entries and two names that differ only in letter case. An archive that the Finder or another tool re-packed, for example with an added folder level, `__MACOSX` or `.DS_Store`, is therefore rejected.
* The limits of §24.2 apply to all declared sizes, including the sum of the uncompressed sizes.

Tree reads `document.json` and the referenced images present in the archive. The following checks apply to each entry it reads.

* The local header must repeat the name, flags and compression method from the central directory. It must also repeat the sizes and CRC-32 unless the ZIP data descriptor flag is set. The bytes produced must stay within the limits of §24.2 and match the uncompressed size and CRC-32 in the central directory.
* `document.json` must be a saved document, without a byte-order mark, that opens as described in §16.1.
* Each referenced image present in the archive must be a PNG within the attachment limits of §17 that Tree can decode.

Tree skips the local headers and contents of unreferenced images and does not store them. A missing referenced image does not prevent import. Its node shows the image error of §17.1.

Before anything is replaced, a dialog **Replace Current Notes?** compares the archive with the current notes (§25.3):

* `“Tree Notes 2026-10-20.zip” (2.5 MB) contains 1,234 nodes and 56 images.`
* A line about the current notes, using the counts saved when the archive check ends.
* When images are missing: `3 images that the notes use are not in the archive. Their nodes will show “Image could not be loaded.”`

The dialog's buttons are **Export Current Notes First**, **Replace Notes** and **Cancel**. Cancel is the default button, and Escape also cancels, because replacing the notes is destructive (§1.3). Export Current Notes First runs the export of §24.3 with the dialog still open and shows its progress and result in the dialog; it is hidden when there are no valid stored notes.

Cancel, at any point before Replace Notes, leaves the notes unchanged. A failure known to occur before the replacement shows `Import failed. <reason>` in the panel until **OK** and leaves the notes unchanged. The reason names the first problem found, for example:

* `The file is not a Tree notes archive, or it is damaged.`
* `The archive contains “__MACOSX/._document.json”, which a Tree notes archive cannot contain. Import the original file that Tree exported.`
* `“attachments/a1.png” is damaged.` or `“attachments/a1.png” is not a usable image. <reason>`
* `document.json does not contain valid Tree notes. <reason>`
* `Your latest changes could not be saved: <reason>` or `Your notes could not be replaced: <reason>`

## 25. Desktop Notes Export and Import

The desktop application exports and imports the notes archive of §24.

### 25.1 Menu Commands

**Export Notes…** and **Import Notes…** are in the File menu, in that order. Both are also available in the command panel (§20.2.28). Both are disabled while the window is starting, in the locked save-failure state (§16.2), and while an export or an import runs. Export is disabled when the stored notes cannot be opened. Import Notes… stays available when the stored document cannot be opened, so an archive can replace it. If Tree cannot read the import journal or finish the replacement it records (§25.4), both commands stay disabled until recovery succeeds.

Both native items show the corresponding export/import symbols (§9.3), including the system's disabled appearance when unavailable.

If the editor reloads while a save or open panel is open, Tree discards the panel's result. When the panel closes, the abandoned choice stops blocking Restart and Install (§26).

### 25.2 Export

Export Notes… opens a save panel named `Tree Notes YYYY-MM-DD.zip` with the local date. Cancelling the panel changes nothing. After a location is chosen, Tree saves pending edits, as Quit does, and exports the live notes from the last saved version that opens (§16.1), with every image they reference. Export omits Archive (§27.6) and never changes the stored notes.

Export otherwise follows §24.3: it runs in the background while editing remains available, shows its progress, Cancel and result in the bottom status bar, leaves out and counts missing or unusable images, and produces no file in the listed failure cases. The archive takes its name only when it is complete: Cancel, a failure or quitting leaves no archive and leaves an existing file of that name unchanged. A file that cannot be written gives `Export failed. The archive could not be saved: <reason>`.

The desktop activity remains visible alongside save or operation errors in the bottom status bar. Dismissing a focused activity returns focus to the previously focused editor or control.

### 25.3 Import

Import Notes… opens an open panel for ZIP files. Cancelling it changes nothing. After a file is chosen, Tree saves pending edits and checks the archive in the background with the panel and Cancel of §24.4. Tree accepts exactly the archives that §24.4 accepts and reports the same reasons. Tree migrates older document formats and rejects any format newer than it supports. Because import moves every current image away (§25.4), images already stored under the same ID cannot conflict. Quitting during the check cancels it.

The **Replace Current Notes?** dialog of §24.4 says `Your current notes have 987 nodes and 40 images. Importing replaces them and moves them to the Replaced Notes folder.` Without stored notes it says `There are no saved notes.`; with notes that cannot be opened, `The saved notes cannot be opened. Importing replaces them and moves their files to the Replaced Notes folder.` Buttons, default, Escape and Export Current Notes First behave as in §24.4; Export Current Notes First opens the save panel of §25.2. Closing the dialog returns focus to where it was.

Tab and Shift+Tab move between the confirmation buttons and stay inside the dialog. In a small window, the archive details and export messages scroll while the title and buttons stay visible. Show the start of a long export result when it arrives. When Export Current Notes First finishes or its save panel is cancelled, focus returns to Cancel, so Enter safely cancels until another button is selected.

* **Replace Notes** shows `Replacing Notes…`, disables the dialog, saves pending edits, replaces the notes (§25.4) and reloads the window, which opens the imported notes. Import does not change preferences.
* The panel then shows `Imported “Tree Notes 2026-10-20.zip”. Your previous notes are in “~/Library/Application Support/Tree/Replaced Notes/2026-10-23 14-05-09”.` with **Show in Finder** and **OK** until OK; Show in Finder selects that folder in the Finder.
* Without previous notes it shows `Imported “Tree Notes 2026-10-20.zip”.` and closes six seconds after appearing or with OK.
* After import, OK receives keyboard focus. Enter or Space closes the result; with previous notes, Shift+Tab reaches Show in Finder, and Tab returns to OK. Closing the focused result returns focus to the editor.
* Cancel and every failure before the replacement leave the notes unchanged and remove what the import prepared; failures show `Import failed. <reason>` until OK.
* A failure after replacement has committed keeps editing blocked and shows `Import failed. <reason> Restart Tree to complete the import.` The next start attempts the recovery described in §25.4.

### 25.4 Replaced Notes

Replace Notes moves the current `document.json`, its retained generations, any interrupted-save and legacy backup files, and the `attachments` folder into a new folder `Replaced Notes/YYYY-MM-DD HH-MM-SS` (local time) in `~/Library/Application Support/Tree/`, keeping the data-directory layout. Files are moved, not copied. When that name exists, ` 2`, ` 3`, … is appended; nothing is moved and no folder is created when there were no stored notes. Preferences stay in place. Once replacement completes, Tree never changes or deletes its Replaced Notes folder; the user removes old ones in the Finder.

The replacement is one logical unit, completed through resumable file moves rather than an all-or-nothing filesystem operation. Before its commit journal is installed, a failure leaves the current notes unchanged. After that point, recovery completes the import instead of rolling it back. The imported notes start without retained generations, and a replaced document or generation is never opened again after the replacement begins. If Tree stops during the replacement, the next start completes it before opening the notes and shows the result of §25.3. Quitting during the replacement waits for it.

If recovery cannot complete, loading fails with `The notes import could not be completed: <reason>` and opens no notes. An unreadable or invalid journal fails before recovery changes files. Recovery from a valid journal may move some files before a later failure; it retains the journal and remaining staged data while replacement is unfinished so a later start can continue. In either journal failure case, Tree shows `Restart Tree to complete the notes import.` and blocks another replacement. Repeated interruptions must preserve both the imported notes and the previous notes moved to Replaced Notes, without opening a partial replacement.
