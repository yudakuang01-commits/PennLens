"""Automated browser regression for static and API-backed deployments."""

import argparse, json, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def exercise(browser, mode):
    page = browser.new_page(viewport=dict(width=1440, height=930))
    errors = []
    writes = []
    events = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: print(m.text[:240], flush=True) if m.type == "error" else None)
    host_checks = []

    def track(r):
        from urllib.parse import urlsplit

        if r.method == "GET":
            return
        u = urlsplit(r.url)
        if (
            args.static
            and u.hostname == urlsplit(args.url).hostname
            and u.path.startswith("/cdn-cgi/challenge-platform/")
            and r.headers.get("content-type", "").startswith("text/plain")
        ):
            host_checks.append(
                dict(
                    path="/cdn-cgi/challenge-platform/",
                    method=r.method,
                    bytes=len(r.post_data_buffer or b""),
                )
            )
        else:
            writes.append(r.method)

    page.on("request", track)
    page.goto(args.url)
    el = page.locator
    expect(el("#coords")).to_be_visible(timeout=15000)
    if args.preview:
        page.screenshot(path=str(args.preview / (mode + ".png")))
    for i in range(3):
        el("#examples button").nth(i).click()
        expected = el("#coords").inner_text()
        el("#rerun").click()
        expect(el("#rerun")).to_be_enabled(timeout=95000)
        print(mode, el("#status").inner_text(), el("#source").inner_text(), flush=True)
        expect(el("#source")).to_have_text(re.compile("^Browser"), timeout=3000)
        actual = el("#coords").inner_text()
        events.append(dict(example=i, saved=expected, live=actual))
        assert actual == expected, (expected, actual)
    el("#truth").check()
    el("#neighbors").uncheck()
    el("#in").click()
    el("#out").click()
    el("#home").click()
    el("summary").click()
    expect(el("#hits button")).to_have_count(5)
    el("#hits button").nth(1).click()
    expect(el("#pinText")).to_have_text("Match 2")
    el("#clear").click()
    expect(el("#detail")).to_be_hidden()
    el("#file").set_input_files(dict(name="broken.jpg", mimeType="image/jpeg", buffer=b"bad"))
    expect(el("#status")).to_contain_text("Cannot run")
    # Allow only static same-origin reads when processing a user-selected file.
    if args.static:
        page.context.route(
            re.compile("^https?://"),
            lambda route: (
                route.continue_()
                if route.request.method == "GET"
                and route.request.url.startswith(args.url.rstrip("/") + "/")
                and "?" not in route.request.url
                else route.abort()
            ),
        )
    el("#file").set_input_files("app/static/examples/e1.jpg")
    expect(el("#source")).to_have_text(re.compile("^Browser"), timeout=10000)
    expect(el("#coords")).to_be_visible(timeout=80000)
    expect(el("#coords")).to_have_text(events[1]["saved"])
    assert not writes, writes
    if not args.static:
        el("#engine").select_option("api")
        el("#rerun").click()
        expect(el("#source")).to_have_text(re.compile("^API"), timeout=10000)
        expect(el("#coords")).to_have_text(events[1]["saved"])
        assert writes == ["POST"]
    el("#results").click()
    expect(el("#study")).to_be_visible()
    el("#back").click()
    el("#about").click()
    expect(el("#info")).to_be_visible()
    el("#close").click()
    el("#examples button").first.click()
    for width in [390, 320, 768, 1280]:
        page.set_viewport_size(dict(width=width, height=845))
        assert page.locator("body").evaluate("b=>b.scrollWidth<=innerWidth"), width
        if args.preview and width == 390:
            page.screenshot(path=str(args.preview / (mode + "-mobile.png")), full_page=True)
    assert not errors, errors
    return dict(
        version=browser.version,
        examples=events,
        page_errors=errors,
        application_writes=writes,
        hosting_challenges=host_checks,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--url", default="http://127.0.0.1:8764")
    p.add_argument("--static", action="store_true")
    p.add_argument("--chromium", action="store_true")
    p.add_argument("--preview", type=Path)
    p.add_argument("--output", type=Path)
    args = p.parse_args()
    report = {}
    with sync_playwright() as pw:
        for engine in [pw.chromium, pw.webkit]:
            b = engine.launch(
                **({"channel": "chrome"} if engine == pw.chromium and not args.chromium else {})
            )
            report[engine.name] = exercise(b, engine.name)
            b.close()
    if args.output:
        args.output.write_text(json.dumps(report, indent=2))
    print("PASS", flush=True)
