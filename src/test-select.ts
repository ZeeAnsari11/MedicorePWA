import userEvent from '@testing-library/user-event'
import { screen, waitFor } from '@testing-library/react'

/** Picks an option of the app's Select (a button that opens a list), by option value or label; a native select works too. */
export async function choose(el: HTMLElement, valueOrLabel: string) {
  if (el.tagName === 'SELECT') return userEvent.selectOptions(el, valueOrLabel)
  await userEvent.click(el)
  const opt = await waitFor(() => {
    const found = screen.getAllByRole('option', { hidden: true }).find((o) => o.getAttribute('data-value') === valueOrLabel || o.getAttribute('aria-label') === valueOrLabel)
    if (!found) throw new Error(`No option ${valueOrLabel}`)
    return found
  })
  await userEvent.click(opt)
}
