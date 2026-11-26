import { useEffect, useState } from 'react'

export function useHashRoute(): string[] {
  const [route, setRoute] = useState(
    () => window.location.hash.replace(/^#/, '') || '/',
  )
  useEffect(() => {
    const onChange = () =>
      setRoute(window.location.hash.replace(/^#/, '') || '/')
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route])
  return route.split('/').filter(Boolean)
}

export function navigate(path: string) {
  if (window.location.hash.replace(/^#/, '') === path) return
  window.location.hash = path
}
