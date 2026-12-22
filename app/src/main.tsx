import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { CssBaseline, ThemeProvider, useColorScheme } from '@mui/material'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import { DeckPage } from './DeckPage'
import { IdeasPage } from './IdeasPage'
import { NowPage } from './NowPage'
import { PresentationPage } from './PresentationPage'
import { ProjectLayout } from './ProjectLayout'
import { ProjectPage } from './ProjectPage'
import { ProjectSettingsPage } from './ProjectSettings'
import { ReviewsPage } from './ReviewsPage'
import { SettingsPage } from './SettingsPage'
import { Shell, type RouteHandle } from './Shell'
import { MODE_STORAGE_KEY, theme } from './theme'
import { EmptyState } from './ui/EmptyState'

const page = (title: string, text: string) => ({
  handle: { title } satisfies RouteHandle,
  element: <EmptyState title={title} text={text} />,
})

// Hash routes: the app is served from a custom protocol, where a reload on a deep path finds no file
const router = createHashRouter([
  {
    element: <Shell />,
    children: [
      { index: true, element: <Navigate to="/now" replace /> },
      { path: 'now', element: <NowPage />, handle: { title: 'Now' } satisfies RouteHandle },
      // Undecided ideas, and the weekly freeze's walkthrough while it's open
      { path: 'ideas', element: <IdeasPage />, handle: { title: 'Ideas' } satisfies RouteHandle },
      // The freeze used to have a page of its own
      { path: 'freeze', element: <Navigate to="/ideas" replace /> },
      { path: 'reviews', element: <ReviewsPage />, handle: { title: 'Reviews' } satisfies RouteHandle },
      // Past weeks and what the next freeze holds; a week's id lights its row
      { path: 'presentation/:week?', element: <PresentationPage />, handle: { title: 'Presentation' } satisfies RouteHandle },
      // A week's presentation itself
      { path: 'presentation/:week/deck', element: <DeckPage />, handle: { title: 'Presentation' } satisfies RouteHandle },
      { path: 'money', ...page('Money', "Your projects' allowances and what Timothy spent show up here.") },
      // Each section of Settings has its own address; /settings opens the first
      { path: 'settings/:section?', element: <SettingsPage />, handle: { title: 'Settings' } satisfies RouteHandle },
      {
        path: 'projects/:id',
        element: <ProjectLayout />,
        handle: { project: true } satisfies RouteHandle,
        children: [
          { index: true, element: <ProjectPage /> },
          { path: 'settings/:section?', element: <ProjectSettingsPage />, handle: { title: 'Settings' } satisfies RouteHandle },
        ],
      },
      { path: '*', element: <Navigate to="/now" replace /> },
    ],
  },
])

/**
 * The windows' look (the glass, the widget, the title bar) follows the app's choice. Tauri sets it
 * for the whole app, and the page then reads it as the Mac's, so "same as your Mac" must clear it
 * (null) rather than name the look the page shows, or it would hold on to it.
 */
function WindowLook() {
  const { mode } = useColorScheme()
  useEffect(() => {
    if (!isTauri() || !mode) return
    void getCurrentWindow()
      .setTheme(mode === 'system' ? null : mode)
      .catch(() => {})
  }, [mode])
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme} defaultMode="system" modeStorageKey={MODE_STORAGE_KEY}>
      <CssBaseline />
      <WindowLook />
      <RouterProvider router={router} />
    </ThemeProvider>
  </StrictMode>,
)
