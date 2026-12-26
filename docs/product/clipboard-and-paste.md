# Clipboard and Paste

## 12. Clipboard

`Cmd+V` is the normal system paste operation.

Paste uses the current clipboard item created by the most recent copy operation. It does not use older clipboard history.

When paste must wait for the clipboard or an image attachment write, it keeps the original insertion point. If the selected target's text differs when the paste returns, Tree cancels the paste and reports “The paste could not finish because editing continued.” The user's edits are preserved. An earlier cut or paste may finish in its requested order. Each successful paste is a separate undo step.

Paste takes the image or the plain text of the clipboard item. It does not read the item's formatted (HTML) representation: pasted text carries no formatting, and its hyperlinks follow §13.

If the current clipboard item exposes both image and text representations, the image takes precedence. Paste the image and do not also paste the text representation.

PNG clipboard images larger than 25 MiB are rejected. The application reports an operation error stating the size limit, leaves the document unchanged, and does not fall back to the item's text representation. Images within this byte limit must also meet the attachment format and pixel limits of §17.

The application must support:

* plain text;
* multiline text;
* images.

When a valid HTTP or HTTPS URL is pasted as a word of its own, it is a clickable hyperlink (§13). The displayed link text is the URL itself. Plain-clicking a link places the editing caret, while `Cmd+click` opens it in the system's default hyperlink application. Links are underlined and use a distinct color that adapts to the light or dark appearance.

Only `http` and `https` URLs are hyperlinks. Invalid URLs and other schemes are pasted as ordinary text.

---

## 13. Plain Text Paste

Plain text is inserted at the current cursor position. In standard desktop editing, text paste replaces a nonempty selection, starting at its lower offset. This applies to keyboard, menu, command panel, context menu and paste events, including links (§13.1) and multiple lines (§14). Keep the original selection range until a valid read succeeds and apply the change as one undo step. Empty or failed reads preserve the text. If an earlier cut or paste consumed the range, a queued paste must not remove text at those offsets again. Image paste keeps its existing placement rules.

It does not replace the entire node.

Example:

```text
abc|def
```

Paste:

```text
XYZ
```

Result:

```text
abcXYZdef
```

* A hyperlink is every whitespace-delimited word of a node's text that is a valid HTTP(S) URL. Its address is its text. This holds however the text was entered, in notes and in Archive, and for notes saved by earlier versions.
* A URL joined to other characters follows the same rule: the whole word is the hyperlink, or none of it is. So `(https://example.com)` is ordinary text, and two URLs with no whitespace between them are one word.
* A pasted valid HTTP(S) URL that forms a word of its own is a hyperlink immediately, in standard editing and Vim Insert, in every line of a multiline paste and in text inserted from a Vim register. No subsequent edit is required. Surrounding text and whitespace remain unchanged. Hyperlink markup in the clipboard does not decide which text is a hyperlink; the pasted text does.
* A URL typed by hand becomes a hyperlink in any node while it is being typed: as soon as its word is a valid HTTP(S) URL, that word is underlined, colored as a link, and clickable, and the caret and focus stay where they were so typing continues without interruption. Typing more characters at its end extends the link.
* A word that is not (or no longer) a valid URL is ordinary text, so a prefix such as `http:/` is plain until the typed word becomes a valid URL. A valid URL begins with `http://` or `https://`, in any letter case, and its host follows the two slashes directly: `https:example.com`, `https:/example.com` and `https:///example.com` are ordinary text.
* Typing whitespace inside a link splits it into words, and each resulting word that is a valid URL is a link.
* During a native text composition (an input method's marked text) a new hyperlink appears when the composition ends.
* A hyperlink is editable character by character in Insert mode, including at its first and last characters. The caret and Normal-mode character motions can stop at each character inside a link. `Backspace` and `Delete` remove one character at a time within or next to a link, as they do for ordinary text.

A hyperlink follows its text through every edit. While its word stays a valid HTTP(S) URL, its clickable destination follows the displayed text, and the link color and underline update immediately. If the word is no longer a valid HTTP(S) URL, the link color and underline disappear immediately and the text remains editable. When further editing makes the word a valid HTTP(S) URL again, link behavior and styling return immediately. An edit changes only the hyperlinks of the words it touches. Pasting text inside an existing hyperlink follows the same rule.

Text inserted directly before or after a hyperlink without whitespace joins its word, so the rule decides again for the whole word. This holds for typing, paste and Vim commands alike.

### 13.1 Selecting, copying, cutting, and pasting linked text

`Cmd+A` visibly selects all text in the currently focused node, including its hyperlinks.

`Cmd+C` copies the selected text. When the selection contains hyperlinks, the clipboard content preserves both the text and the clickable hyperlink ranges.

In Vim Normal, `Cmd+C` copies the attached image to the system clipboard when the block caret is on the image and there is no text selection. It leaves the caret and the Vim register in place.

Copying does not clear or otherwise change the visible text selection.

`Cmd+X` cuts the selected text. When the selection contains hyperlinks, the cut clipboard content preserves both the text and the clickable hyperlink ranges.

Cutting writes the selection to the clipboard before removing it from the node. If the node's text differs when the write finishes, Tree cancels the removal and reports “The cut could not finish because the text changed.” The clipboard write still copies the original selection. Tree preserves the user's edits.

Pasting that content into another node inserts the text, and its hyperlinks follow §13 like any other pasted text. A selected part of a hyperlink is a hyperlink where it is pasted only when it forms a valid HTTP(S) URL word there.

### 13.2 Editable-node context menu

Secondary-clicking an editable node text field opens the native macOS context menu with Cut, Copy, Paste and Select All. The menu is available for both plain-text nodes and nodes containing hyperlinks. Read-only fields and other controls do not offer this menu. The selected text stays in the editor when the menu opens.

The editing commands use the same selection, clipboard, hyperlink, image-paste, multiline-paste, undo, and persistence behavior as their keyboard commands. Within one node, secondary-clicking inside an existing selection preserves it; secondary-clicking elsewhere places the insertion point there, and on another node it also moves the focus to that node. A `Ctrl` click on macOS does the same. Vim editing follows the same rule with its modes (§20.2.6). Selection and caret state are never shared between nodes.

---

## 14. Multiline Text Paste

Each pasted line becomes a separate node.

Paste accepts LF, CRLF, and CR line endings. Each of them ends one line.

The first line is inserted at the insertion point from §13.

The remaining original text is moved to the final resulting node.

The final resulting node receives focus, with the caret after the final pasted line and before the remaining original text. Hyperlink decoration of any pasted line must preserve this destination, including when it is outside the previous visible range.

Example:

Current node:

```text
abc|def
```

Paste:

```text
one
two
three
```

Result:

```text
abcone
two
threedef
```

If the original node had an image:

* the image remains attached to the final node containing the remainder of the original text;
* newly created intermediate nodes have no image.
