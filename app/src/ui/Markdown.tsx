import { memo, type MouseEvent } from 'react'
import { Box } from '@mui/material'
import { invoke, isTauri } from '@tauri-apps/api/core'
import ReactMarkdown from 'react-markdown'
import { Link as RouterLink } from 'react-router'
import remarkGfm from 'remark-gfm'

// Copied from Tola's renderer (web/src/tasks/Markdown.tsx), without its task links, mentions,
// docs chips and pictures.

const PLUGINS = [remarkGfm]

/** A link to one of the app's own pages ("/projects/3?idea=12"), as a path for the router; null for anything else */
const appPath = (href: string | undefined): string | null => (href && href.startsWith('/') && !href.startsWith('//') ? href : null)

/** The app's webview opens no new windows, so another site goes to the default browser (the shell plugin allows http(s) and mailto) */
const openOutside = (e: MouseEvent<HTMLAnchorElement>, href: string | undefined) => {
  if (!href || !isTauri()) return
  e.preventDefault()
  void invoke('plugin:shell|open', { path: href }).catch(() => {})
}

/**
 * Markdown (GitHub's flavour: tables, task lists, strikethrough, autolinks) in the panel's
 * look: compact paragraphs and lists, small headings, code in mono on a faint fill. Raw HTML is
 * never rendered (react-markdown escapes it) and unsafe link targets are dropped by its URL
 * filter. Links to the app's pages open in the app, other sites in a new tab; pictures show as
 * their alt text, so nothing is fetched from elsewhere.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <Box
      sx={{
        overflowWrap: 'anywhere',
        lineHeight: 1.5,
        '& > :first-child': { mt: 0 },
        '& > :last-child': { mb: 0 },
        '& p, & ul, & ol, & pre, & table, & blockquote': { my: 0.75 },
        '& h1, & h2, & h3, & h4, & h5, & h6': { fontWeight: 550, mt: 1.5, mb: 0.5, lineHeight: 1.35, fontSize: '0.8125rem' },
        '& h1, & h2': { fontSize: '0.875rem' },
        '& ul, & ol': { pl: 2.25 },
        '& li + li': { mt: 0.25 },
        '& li > p': { my: 0 },
        '& li > input[type="checkbox"]': { m: 0, mr: 0.75, verticalAlign: 'middle' },
        '& ul:has(> li > input[type="checkbox"])': { listStyle: 'none', pl: 0.25 },
        '& strong': { fontWeight: 600 },
        '& code': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.75rem', bgcolor: 'var(--ui-fill)', borderRadius: '4px', px: 0.5, py: 0.125 },
        '& pre': { bgcolor: 'var(--ui-fill)', borderRadius: '6px', p: 1.25, overflowX: 'auto' },
        '& pre code': { bgcolor: 'transparent', p: 0 },
        '& blockquote': { mx: 0, pl: 1.25, borderLeft: '2px solid var(--ui-field-border)', color: 'text.secondary' },
        '& table': { borderCollapse: 'collapse', display: 'block', overflowX: 'auto', fontSize: '0.75rem' },
        '& th, & td': { borderBottom: '1px solid var(--ui-hairline)', px: 0.75, py: 0.5, textAlign: 'left' },
        '& th': { fontWeight: 550 },
        '& hr': { border: 0, borderTop: '1px solid var(--ui-hairline)', my: 1.5 },
        '& a': { color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } },
      }}
    >
      <ReactMarkdown
        remarkPlugins={PLUGINS}
        components={{
          a: ({ node: _node, href, children, ...props }) => {
            const path = appPath(href)
            if (path) return <RouterLink {...props} to={path}>{children}</RouterLink>
            return (
              <a {...props} href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => openOutside(e, href)}>
                {children}
              </a>
            )
          },
          img: ({ alt }) => <>{alt}</>,
          // A task list's boxes show the state
          input: ({ node: _node, ...props }) => <input {...props} disabled aria-label="Checklist item" />,
        }}
      >
        {text}
      </ReactMarkdown>
    </Box>
  )
})
