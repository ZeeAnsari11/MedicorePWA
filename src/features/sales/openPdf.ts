import { apiBlob } from '@/api/client'

/**
 * Opens a server-made PDF. The tab is opened synchronously (inside the click) so pop-up blockers allow it, then pointed
 * at the document. PDFs are made by the server, so this needs a connection.
 */
export async function openPdf(path: string): Promise<void> {
  const tab = window.open('', '_blank')
  try {
    const blob = await apiBlob(path)
    const url = URL.createObjectURL(blob)
    if (tab) tab.location.href = url
    else window.location.href = url
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (e) {
    tab?.close()
    throw e
  }
}
