# Vardellis

Local viewer for log and text files. Search, grep filters, level badges, a time histogram, and a line detail pane. Files stay on this machine.

## Run

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8080
```

Then visit `http://127.0.0.1:18743/`. Add `?demo=1` to load the sample app log with search, level filters, histogram, and the detail pane. Add `?selftest=1` to run the built-in checks.

## Features

- Open a file by drop or the file picker. Three generated samples: app log, access log, JSON lines.
- Virtualized line list for large files. Line numbers, jump to line, top and bottom.
- Timestamps and levels: ERROR, WARN, INFO, DEBUG, TRACE, including lowercase and `[brackets]`. Access-log status 4xx maps to WARN, 5xx to ERROR.
- Search: plain text or regex, case toggle, whole word. Match count, next and previous, highlighted hits. Overview ruler marks hits and errors.
- Filters: grep (show matching lines), hide matching lines, level checkboxes, time range.
- Highlight rules with underline, box, or bold. Saved in the browser.
- Detail pane: timestamp, level, logger, message, pretty JSON, copy line.
- Histogram of lines over time with errors stacked. Click a bar to jump. Level counts beside the chart.
- Follow mode re-reads the last opened file. Wrap toggle. Font size.
- Bookmarks with a list. Encoding note and a manual encoding menu (`TextDecoder`).

## Controls

| Action | Control |
|---|---|
| Open file | Open, drop, or Cmd/Ctrl+O |
| Search | Cmd/Ctrl+F |
| Next / previous match | Enter / Shift+Enter |
| Jump to line | Go to line or Cmd/Ctrl+G |
| Move selection | Arrow keys in the log |
| Top / bottom | Top, Bottom, Home, End |

## Tech notes

Vanilla HTML, CSS, and JavaScript. No network calls. System fonts only. The line list renders the visible window plus a small overscan. Lines longer than 4000 characters are clipped in the list; the detail pane still shows the parsed message. Highlight rules and bookmarks use `localStorage`. Encoding detection checks BOM bytes, UTF-16 null patterns, then UTF-8, and falls back to Windows-1252.

## License

MIT. See [LICENSE](LICENSE).

Part of my [portfolio](https://github.com/bbdll/portfolio).
