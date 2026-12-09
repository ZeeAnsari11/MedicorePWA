import { useRegisterSW } from 'virtual:pwa-register/react'
import { useInstallPrompt } from '@/hooks/useInstallPrompt'

export function PwaPrompts() {
  const { needRefresh, offlineReady, updateServiceWorker } = useRegisterSW()
  const { canInstall, install } = useInstallPrompt()
  const [refresh, setRefresh] = needRefresh
  const [ready, setReady] = offlineReady

  if (!refresh && !ready && !canInstall) return null
  return (
    <div className="fixed inset-x-0 bottom-20 z-30 mx-auto w-[calc(100%-2rem)] max-w-md space-y-2">
      {refresh && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-neutral-900 p-3 text-sm text-white shadow-lg">
          <span>Update available. Unsynced data is kept.</span>
          <span className="flex gap-2">
            <button className="rounded-lg bg-teal-600 px-3 py-1.5" onClick={() => void updateServiceWorker(true)}>
              Reload
            </button>
            <button className="px-2" onClick={() => setRefresh(false)}>Later</button>
          </span>
        </div>
      )}
      {ready && !refresh && (
        <div role="status" className="flex items-center justify-between rounded-xl bg-neutral-900 p-3 text-sm text-white shadow-lg">
          <span>Ready to work offline.</span>
          <button className="px-2" onClick={() => setReady(false)}>OK</button>
        </div>
      )}
      {canInstall && (
        <div className="flex items-center justify-between rounded-xl bg-neutral-900 p-3 text-sm text-white shadow-lg">
          <span>Install Medicore on this device</span>
          <button className="rounded-lg bg-teal-600 px-3 py-1.5" onClick={() => void install()}>Install</button>
        </div>
      )}
    </div>
  )
}
