/**
 * The notes of `historicalNotes` after the current version saves them: the image size read from the
 * attachment header (a 1×1 PNG in these tests) is stored with the image (`docs/PRODUCT.md` §17).
 */
export function savedHistoricalNotes(version: number, edit = '') {
  const notes = structuredClone(readHistoricalNotes(version, edit))
  const entry = notes.document.roots[0]!.children[0] as unknown as { attachment: Record<string, unknown> }
  entry.attachment['width'] = 1
  entry.attachment['height'] = 1
  return notes
}

/**
 * The notes of `historicalNotes` as the current version reads them: without keywords, the days and the fold choices
 * of the removed Agenda (ADR 0040), the workspace tabs, the sidebar width and hidden choice (ADR 0048), the
 * marks (ADR 0049) and the saved hyperlink ranges, which Tree ignores. The notes open at the saved location, also
 * when the saved active tab is Archive.
 */
export function readHistoricalNotes(version: number, edit = '') {
  const notes = structuredClone(historicalNotes(version, edit)) as ReturnType<typeof historicalNotes> & {
    document: { agendaDays?: unknown }
    view?: { agendaFolds?: unknown; workspaceTabs?: unknown; tabColumnWidth?: unknown; tabColumnHidden?: unknown }
  }
  delete notes.document.keywords
  delete notes.document.agendaDays
  delete notes.view?.agendaFolds
  delete notes.view?.workspaceTabs
  delete notes.view?.tabColumnWidth
  delete notes.view?.tabColumnHidden
  delete (notes.document.roots[0]!.children[0] as { marked?: unknown }).marked
  delete (notes.document.roots[1] as { marked?: unknown }).marked
  delete (notes.document.roots[0]!.children[1] as { links?: unknown }).links
  return notes
}

/** Each fixture contains only fields the corresponding notes format could write. */
export function historicalNotes(version: number, edit = '') {
  return {
    version,
    document: {
      roots: [
        {
          id: 'project',
          text: 'Project',
          children: [
            {
              id: 'entry',
              text: 'Notes\n第二行' + edit,
              attachment: {
                id: 'diagram',
                mimeType: 'image/png',
                ...(version >= 4 ? { searchText: 'Recognized diagram label' } : {}),
              },
              children: [],
              ...(version >= 5 ? { starred: true } : {}),
              // Builds before the star and mark exclusivity rule could save both flags; the star stays (ADR 0049).
              ...(version >= 6 ? { marked: true } : {}),
            },
            {
              id: 'branch',
              text: 'https://example.org',
              // Formats 2 to 10 could store the hyperlink ranges of a node; Tree now finds hyperlinks in the text.
              ...(version >= 2 ? { links: [{ start: 0, end: 19, url: 'https://example.org' }] } : {}),
              children: [
                { id: 'leaf', text: 'Nested', children: [], ...(version >= 4 ? { struckThrough: true } : {}) },
              ],
              ...(version >= 4 ? { struckThrough: true } : {}),
            },
          ],
        },
        // Format 6 and later could mark a node; marks left the product (ADR 0049).
        { id: 'other', text: 'Other root', children: [], ...(version >= 6 ? { marked: true } : {}) },
      ],
      ...(version >= 7 ? { keywords: ['Nested', 'Other root'] } : {}),
      // Version 8 stored the notes of the removed Agenda in their own forest.
      ...(version === 8
        ? {
            agendaDays: [
              {
                id: 'agenda-day:20734',
                text: '2026-10-08',
                children: [{ id: 'dated', text: 'Dated note', children: [] }],
              },
            ],
          }
        : {}),
    },
    location: { currentParentId: 'project', selectedNodeId: 'entry' },
    ...(version >= 3
      ? {
          view: {
            expandedIds: ['branch'],
            ...(version >= 4 && version <= 8 ? { agendaFolds: { days: [5], overdueWeeks: [4] } } : {}),
            // The only tab showed Agenda.
            ...(version === 8 ? { workspaceTabs: { active: 0, list: [{ agenda: true }] } } : {}),
            // Archive was the active tab; the location is the live place behind it. Nothing was archived. The tab
            // column was dragged wider and hidden (ADR 0038; the sidebar removed in ADR 0048 kept both fields).
            ...(version === 9
              ? {
                  workspaceTabs: {
                    active: 1,
                    list: [
                      { location: { currentParentId: null, selectedNodeId: 'other' }, selectedRowTop: 20 },
                      { trash: true },
                    ],
                  },
                  tabColumnWidth: 260,
                  tabColumnHidden: true,
                }
              : {}),
          },
        }
      : {}),
  }
}
