"""Cheap layout checks for every page at phone and desktop widths, in one run.

Usage:
  <python with playwright> ui_check.py BASE_URL PATH [PATH ...]
      [--widths 390,1440] [--shots DIR] [--all-shots] [--no-clicks]

Prints one line per problem, then a one-line summary, so the output stays small.
Screenshots are taken only for pages with problems (or every page with --all-shots).
Exit code: 0 when clean, 1 when problems were found, 2 on a setup error.
"""
import argparse
import os
import sys

from playwright.sync_api import sync_playwright

CHECKS_JS = r"""
() => {
  const out = [];
  const de = document.documentElement;
  const vw = window.innerWidth;
  if (de.scrollWidth > vw + 1) out.push(['sideways-scroll', `page is ${de.scrollWidth}px wide, viewport ${vw}px`]);

  const visible = el => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const label = el => {
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const text = (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
  };

  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 && getComputedStyle(el).position !== 'fixed') {
      out.push(['off-screen', `${label(el)} reaches ${Math.round(r.right)}px`]);
    }
    const s = getComputedStyle(el);
    const clips = ['hidden', 'clip'].includes(s.overflowX) || s.textOverflow === 'ellipsis';
    if (!clips && el.children.length === 0 && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
      out.push(['text-overflow', `${label(el)} text is ${el.scrollWidth}px in a ${el.clientWidth}px box`]);
    }
  }

  const controls = [...document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="checkbox"]')].filter(visible);
  for (let i = 0; i < controls.length; i++) {
    const a = controls[i].getBoundingClientRect();
    for (let j = i + 1; j < controls.length; j++) {
      if (controls[i].contains(controls[j]) || controls[j].contains(controls[i])) continue;
      const b = controls[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 4 && h > 4) out.push(['overlap', `${label(controls[i])} overlaps ${label(controls[j])}`]);
    }
  }
  return out.slice(0, 40);
}
"""

TOGGLES_JS = r"""
() => [...document.querySelectorAll('button, [role="button"], [role="switch"], [role="checkbox"], input[type="checkbox"], input[type="radio"]')]
  .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.disabled; })
  .slice(0, 25)
  .map((el, i) => { el.setAttribute('data-ui-check', String(i)); return i; })
"""


def state(page, i):
    return page.evaluate(
        """i => { const el = document.querySelector(`[data-ui-check="${i}"]`);
                 return el ? [el.outerHTML.length, el.getAttribute('aria-pressed'), el.getAttribute('aria-checked'),
                              el.getAttribute('aria-expanded'), el.checked, document.body.innerHTML.length, location.href] : null }""",
        i,
    )


def check_clicks(page, url):
    problems = []
    for i in page.evaluate(TOGGLES_JS):
        before = state(page, i)
        if before is None:
            continue
        try:
            page.click(f'[data-ui-check="{i}"]', timeout=2000, no_wait_after=True)
            page.wait_for_timeout(150)
        except Exception as err:
            problems.append(('no-click', f'control {i}: {str(err).splitlines()[0][:80]}'))
            continue
        after = state(page, i)
        if after == before:
            problems.append(('no-response', f'control {i} changed nothing when clicked'))
        if page.url != url:
            page.goto(url, wait_until='networkidle')
            page.evaluate(TOGGLES_JS)
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('base')
    ap.add_argument('paths', nargs='+')
    ap.add_argument('--widths', default='390,1440')
    ap.add_argument('--shots')
    ap.add_argument('--all-shots', action='store_true')
    ap.add_argument('--no-clicks', action='store_true')
    a = ap.parse_args()
    widths = [int(w) for w in a.widths.split(',')]
    if a.shots:
        os.makedirs(a.shots, exist_ok=True)

    total = 0
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for w in widths:
            ctx = browser.new_context(viewport={'width': w, 'height': 900 if w > 600 else 844})
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e).splitlines()[0][:100]))
            for path in a.paths:
                url = a.base.rstrip('/') + '/' + path.lstrip('/')
                errors.clear()
                try:
                    page.goto(url, wait_until='networkidle', timeout=20000)
                except Exception as err:
                    print(f'{path} @{w}: load-failed {str(err).splitlines()[0][:100]}')
                    total += 1
                    continue
                found = [tuple(x) for x in page.evaluate(CHECKS_JS)]
                if not a.no_clicks:
                    found += check_clicks(page, page.url)
                found += [('js-error', e) for e in errors]
                for kind, msg in found:
                    print(f'{path} @{w}: {kind} {msg}')
                total += len(found)
                if a.shots and (found or a.all_shots):
                    name = (path.strip('/').replace('/', '_') or 'home') + f'@{w}.png'
                    page.screenshot(path=os.path.join(a.shots, name), full_page=True)
            ctx.close()
        browser.close()
    print(f'SUMMARY: {total} problem(s) across {len(a.paths)} page(s) at {len(widths)} width(s)')
    return 1 if total else 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as err:
        print(f'SETUP ERROR: {err}')
        sys.exit(2)
