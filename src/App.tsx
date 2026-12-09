import { useEffect, useMemo } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { authStore } from '@/auth/auth-store'

export default function App() {
  const router = useMemo(() => createBrowserRouter(routes), [])
  useEffect(() => {
    void authStore.init()
  }, [])
  return <RouterProvider router={router} />
}
