import { useEffect, useRef, useState } from "react"
import { registerSW } from "virtual:pwa-register"
import { IconRefresh } from "@tabler/icons-react"
import { updateTiming } from "./updateTiming"

/**
 * Install app updates at moments nobody can notice: while the page is hidden, or as it starts or
 * returns after a long absence and before any input. Each window reloads only when its own drafts and
 * pending saves allow it. An update that finds no such moment for a long time gets a quiet button.
 */
export function UpdateNotice(
  /** No external configuration. */
  _props: Props,
) {
  const [offered, setOffered] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState<string>()
  const state = useRef<UpdateState>({
    activated: false,
    requested: false,
    manual: false,
    lastCheck: 0,
    freshUntil: 0,
  })
  const events = useRef<UpdateEvents>(undefined)

  useEffect(() => {
    const current = state.current
    // Strict Mode repeats effects; registration and its callbacks must stay singular.
    if (current.activate) return
    current.lastCheck = Date.now()
    // A cold start, such as iOS relaunching an evicted app, is as unnoticeable as a return.
    current.freshUntil = Date.now() + updateTiming.returnGrace
    /** A new worker took control of this window, whichever window activated it. */
    const activated = () => {
      if (current.activated) return
      current.activated = true
      current.pendingSince ??= Date.now()
      events.current?.activated()
    }
    // workbox-window reports a waiting worker only after a short delay, and vite-plugin-pwa
    // reports activation only after that. Another window can activate the worker first.
    if (navigator.serviceWorker?.controller)
      navigator.serviceWorker.addEventListener("controllerchange", activated)
    current.activate = registerSW({
      onRegisteredSW: (_url, registration) => {
        current.registration = registration
      },
      onNeedRefresh: () => {
        current.pendingSince ??= Date.now()
        events.current?.ready()
      },
      onNeedReload: activated,
    })
  }, [])

  useEffect(() => {
    const current = state.current
    let retry: ReturnType<typeof setTimeout> | undefined

    /** Ask the browser to fetch the worker script; otherwise it checks only when a page loads. */
    const check = () => {
      current.lastCheck = Date.now()
      current.registration?.update().catch(() => {})
    }

    /** Hidden pages, and fresh starts or returns before any input, can reload unnoticed. */
    const unnoticed = () => document.visibilityState === "hidden" || Date.now() < current.freshUntil

    /** Apply a waiting update now if this is a quiet moment and nothing unsaved would be lost. */
    const installQuietly = () => {
      if (current.pendingSince === undefined || current.manual || !unnoticed()) return true
      if (!leaveAllowed()) return false
      void install(current).catch(() => {
        // The next quiet moment tries again; a long wait still reaches the button.
        current.requested = false
      })
      return true
    }

    /** Keep retrying while hidden, since drafts often finish saving just after the page hides. */
    const installWhileHidden = (attempt = 0) => {
      clearTimeout(retry)
      if (installQuietly() || attempt >= hiddenRetries) return
      retry = setTimeout(() => {
        if (document.visibilityState === "hidden") installWhileHidden(attempt + 1)
      }, updateTiming.hiddenRetry)
    }

    /** Offer the button once an update has waited too long for a quiet moment. */
    const offerIfOverdue = () => {
      if (
        current.pendingSince !== undefined &&
        Date.now() - current.pendingSince >= updateTiming.offerAfter
      )
        setOffered(true)
    }

    /** Leaving the app is the main quiet moment. */
    const hidden = () => {
      current.hiddenAt = Date.now()
      current.freshUntil = 0
      installWhileHidden()
    }
    /** Returning checks for updates, and after a long absence opens a quiet moment. */
    const visibility = () => {
      if (document.visibilityState === "hidden") return hidden()
      clearTimeout(retry)
      const away = Date.now() - (current.hiddenAt ?? Date.now())
      if (away >= updateTiming.longAbsence)
        current.freshUntil = Date.now() + updateTiming.returnGrace
      check()
      installQuietly()
      offerIfOverdue()
    }
    /** Once someone touches the app, a reload would interrupt them. */
    const input = () => {
      current.freshUntil = 0
    }
    const tick = setInterval(() => {
      if (document.visibilityState !== "visible") return
      if (Date.now() - current.lastCheck >= updateTiming.checkEvery) check()
      offerIfOverdue()
    }, tickEvery)

    events.current = {
      ready: () => installWhileHidden(),
      activated: () => {
        if (current.manual) {
          current.manual = false
          setUpdating(false)
          if (leaveAllowed()) location.reload()
          else setError(saveFirst)
        } else if (current.requested && leaveAllowed()) location.reload()
        // A save may still be finishing, here or while another window activated the worker.
        else installWhileHidden()
        current.requested = false
      },
    }
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pagehide", hidden)
    for (const type of inputEvents) window.addEventListener(type, input, { capture: true })
    return () => {
      events.current = undefined
      clearTimeout(retry)
      clearInterval(tick)
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("pagehide", hidden)
      for (const type of inputEvents) window.removeEventListener(type, input, { capture: true })
    }
  }, [])

  /** Install on request from the fallback button, explaining when unsaved work blocks it. */
  const installNow = async () => {
    const current = state.current
    if (current.manual) return
    setError(undefined)
    if (!leaveAllowed()) {
      setError(saveFirst)
      return
    }
    current.manual = !current.activated
    setUpdating(current.manual)
    try {
      await install(current)
    } catch {
      current.manual = false
      current.requested = false
      setUpdating(false)
      setError("Could not install the update. Try again.")
    }
  }

  return offered ? (
    <aside
      aria-label="App update"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-40 max-w-[calc(100vw-2rem)] rounded-lg border border-[#e2e6eb] bg-white p-3 text-sm shadow-lg"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p role="status" className="m-0">
          An update is ready.
        </p>
        <button
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-transparent bg-[#1f4e79] px-3 py-2 font-semibold whitespace-nowrap text-white hover:bg-[#183e61] disabled:cursor-wait disabled:bg-[#526f89]"
          disabled={updating}
          onClick={() => void installNow()}
        >
          <IconRefresh aria-hidden="true" size={18} className="shrink-0" />
          {updating ? "Updating…" : "Update now"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 max-w-72 text-[#b42318]">
          {error}
        </p>
      )}
    </aside>
  ) : null
}

/** Activate the downloaded worker, or reload if another window already did. */
async function install(
  /** This window's update state. */
  current: UpdateState,
) {
  if (current.activated) {
    location.reload()
    return
  }
  current.requested = true
  await current.activate?.()
}

/** Honor the same draft and local-save guards used when leaving the app. */
function leaveAllowed() {
  const leaving = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(leaving)
  return !leaving.defaultPrevented
}

const hiddenRetries = 30
const tickEvery = 60_000
const saveFirst = "Finish saving your changes, then try again."
const inputEvents = ["pointerdown", "keydown", "touchstart", "wheel"] as const

type UpdateState = {
  /** Send the waiting worker its skip-waiting message. */
  activate?: (reloadPage?: boolean) => Promise<void>
  /** The registration whose worker script is checked for changes. */
  registration?: ServiceWorkerRegistration
  /** When this window first learned of the update. */
  pendingSince?: number
  /** Whether the new worker already controls this window, so only a reload remains. */
  activated: boolean
  /** Whether this window activated the worker at a moment it chose. */
  requested: boolean
  /** Whether the fallback button is activating the worker. */
  manual: boolean
  /** When the update was last checked for. */
  lastCheck: number
  /** When the page was last hidden. */
  hiddenAt?: number
  /** Until when a start or return counts as unnoticed; input ends it early. */
  freshUntil: number
}

type UpdateEvents = {
  /** A new worker is waiting. */
  ready: () => void
  /** A new worker took control of this window. */
  activated: () => void
}

type Props = Record<string, never>
