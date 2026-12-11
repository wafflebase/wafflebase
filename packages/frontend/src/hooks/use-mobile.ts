import * as React from "react"
import { MOBILE_BREAKPOINT, PHONE_MEDIA_QUERY } from "@/lib/breakpoints"

export { MOBILE_BREAKPOINT }

/**
 * React hook that tracks whether the viewport is below the mobile breakpoint.
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(PHONE_MEDIA_QUERY)
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    }
    mql.addEventListener("change", onChange)
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isMobile
}
