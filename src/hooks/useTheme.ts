import { useCallback, useEffect, useState } from 'react'
import { readPref, writePref } from '@/lib/safe-storage'

export type ThemePref = 'system' | 'light' | 'dark'
const KEY = 'medicore.theme'

function apply(pref: ThemePref) {
  const dark =
    pref === 'dark' || (pref === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
}

export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(() => {
    const v = readPref(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  })

  useEffect(() => {
    apply(pref)
    if (pref !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => apply('system')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [pref])

  const update = useCallback((next: ThemePref) => {
    writePref(KEY, next)
    setPref(next)
  }, [])

  return { pref, setPref: update }
}
