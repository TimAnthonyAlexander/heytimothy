import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CssBaseline, ThemeProvider } from '@mui/material'
import { createHashRouter, Navigate, RouterProvider } from 'react-router'
import '@fontsource-variable/inter'
import { ProjectPage } from './ProjectPage'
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
      { index: true, element: <Navigate to="/freeze" replace /> },
      { path: 'freeze', ...page('Weekly freeze', 'Nothing to decide yet. What Timothy builds and plans for your projects shows up here.') },
      { path: 'presentation', ...page('Presentation', "This week's presentation shows up here once Timothy has built something.") },
      { path: 'money', ...page('Money', "Your projects' allowances and what Timothy spent show up here.") },
      { path: 'settings', ...page('Settings', 'Nothing to set yet.') },
      { path: 'projects/:id', element: <ProjectPage />, handle: { project: true } satisfies RouteHandle },
      { path: '*', element: <Navigate to="/freeze" replace /> },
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
