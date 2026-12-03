# Little Zen

Open URLs and Google searches in Zen's Little Zen window — the small, chromeless
window Zen added in 1.25b — with suggestions from your history. Like Little Arc,
for Zen Browser.

Adapted from this repository's Little Chrome.

## Requirements

- Zen Browser 1.25b or newer, on Linux or Windows.
- **Settings → Links → “Links from other apps open in Little Zen”** enabled.
  The extension hands the URL to the browser's command line, which Zen routes
  exactly like a link from another application. With the setting off, the page
  opens as a normal tab instead.
- `sqlite3` for history suggestions; without it windows still open and the list
  says what is missing.

On Linux Zen's profiles live in `~/.config/zen` (`$XDG_CONFIG_HOME/zen`). On
Windows they live in `%APPDATA%\zen`; `zen.exe` is looked for on `PATH` and in
`%PROGRAMFILES%\Zen Browser`, `%PROGRAMFILES(X86)%\Zen Browser` and
`%LOCALAPPDATA%\Zen Browser`, because the installer does not add it to `PATH`.

## Commands

| Command | Does |
| --- | --- |
| Open Little Zen | type a URL or search; the first row is what you typed, history matches follow |
| Open URL in Little Zen | the same for a hotkey or script, without suggestions |
| Manage Hidden Suggestions | review and unhide hidden pages and sites |

An input with a scheme opens as is; one with whitespace is a Google search;
`localhost`, `127.0.0.1`, `[::1]`, `*.localhost` and `*.test` get `http://`;
other domains get `https://`; anything else is a search.

## Preferences

None. The profile the browser opens is read from `profiles.ini`, and Little Zen
remembers its own window size.

## Hiding suggestions

`Ctrl+X` hides a page, `Ctrl+Shift+X` hides its site. Hidden entries are kept per
profile in local storage, never in the browser's history; both actions offer
undo.

## Network

None. `places.sqlite` and `favicons.sqlite` are copied to a temp directory and
queried locally; favicons go to the extension's support directory.

## Differences from Little Chrome

- One browser, no Browser preference, and no window size: Little Zen remembers
  the size the user last left it at.
- Chromium's `--app` has no Firefox equivalent, so the extension relies on Zen's
  own routing of external links.
- History comes from `places.sqlite`: `frecency` ranks suggestions, and a page
  whose URL starts with the first word goes first.

## Not verified

- Window size and placement are Zen's. The launch was checked by reading the
  window list and OCR of the rendered list; the return-to-previous-application
  behaviour and multi-monitor placement were not exercised.
- The Hide, Unhide and Copy actions were not pressed. The SQL behind them is
  checked against fixture databases.
- Only the profile `profiles.ini` marks as default was used; a second profile is
  covered by unit checks, not by launching with it.
- Windows discovery and the `%APPDATA%\zen` profile root are covered by a check
  that simulates the platform and a fake `zen.exe`; Zen was never launched on
  Windows, and neither was `sqlite3.exe`.
