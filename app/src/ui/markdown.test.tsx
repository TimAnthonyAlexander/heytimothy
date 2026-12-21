import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from './Markdown'

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />)

describe('Markdown in Talk', () => {
  test('renders emphasis, lists, code and tables', () => {
    const out = html('**Ollie** is quiet.\n\n- one\n- two\n\nRun `bun test`.\n\n| a | b |\n|---|---|\n| 1 | 2 |')
    expect(out).toContain('<strong>Ollie</strong>')
    expect(out).toContain('<li>one</li>')
    expect(out).toContain('<code>bun test</code>')
    expect(out).toContain('<td>1</td>')
  })

  test('never renders raw HTML, and other sites open in a new tab', () => {
    const out = html('<script>alert(1)</script>\n\nSee [site](https://example.com).')
    expect(out).not.toContain('<script>')
    expect(out).toContain('target="_blank"')
  })
})
