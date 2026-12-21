import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import { FreezePage } from './FreezePage'
import { NowPage } from './NowPage'
import { ProjectLayout } from './ProjectLayout'
import { ProjectPage } from './ProjectPage'
import { ProjectSettingsPage } from './ProjectSettings'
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
      { path: 'freeze', element: <FreezePage />, handle: { title: 'Weekly freeze' } satisfies RouteHandle },
      { path: 'presentation', ...page('Presentation', "This week's presentation shows up here once Timothy has built something.") },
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme} defaultMode="light" modeStorageKey={MODE_STORAGE_KEY}>
      <CssBaseline />
      <RouterProvider router={router} />
    </ThemeProvider>
  </StrictMode>,
)
