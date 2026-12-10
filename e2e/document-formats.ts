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
 * The notes of `historicalNotes` as the current version reads them: without the days, the fold choices
 * and the tab of the removed Agenda (ADR 0040). The only tab becomes an ordinary tab, which is not saved.
 */
export function readHistoricalNotes(version: number, edit = '') {
  const notes = structuredClone(historicalNotes(version, edit)) as ReturnType<typeof historicalNotes> & {
    document: { agendaDays?: unknown }
    view?: { agendaFolds?: unknown; workspaceTabs?: unknown }
  }
  delete notes.document.agendaDays
  delete notes.view?.agendaFolds
  delete notes.view?.workspaceTabs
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
            },
            {
              id: 'branch',
              text: 'https://example.org',
              ...(version >= 2 ? { links: [{ start: 0, end: 19, url: 'https://example.org' }] } : {}),
              children: [
                { id: 'leaf', text: 'Nested', children: [], ...(version >= 4 ? { struckThrough: true } : {}) },
              ],
              ...(version >= 4 ? { struckThrough: true } : {}),
            },
          ],
        },
        { id: 'other', text: 'Other root', children: [], ...(version >= 6 ? { marked: true } : {}) },
      ],
      ...(version >= 7 ? { keywords: ['Nested', 'Other root'] } : {}),
      // Version 8 stored the notes of the removed Agenda in their own forest.
      ...(version >= 8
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
            ...(version >= 4 ? { agendaFolds: { days: [5], overdueWeeks: [4] } } : {}),
            // The only tab showed Agenda.
            ...(version >= 8 ? { workspaceTabs: { active: 0, list: [{ agenda: true }] } } : {}),
          },
        }
      : {}),
  }
}
