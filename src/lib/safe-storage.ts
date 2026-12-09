/** localStorage can throw (private mode, blocked storage); never let it break the UI. */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* preference simply isn't remembered */
  }
}
