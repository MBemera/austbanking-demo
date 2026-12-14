"""Browser checks for the local demo. Requires Python Playwright and Chromium."""
import os
import secrets
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import sync_playwright


@contextmanager
def service(command, env, output, ready):
    with output.open("w") as log, subprocess.Popen(command, env=env, stdout=log, stderr=log) as proc:
        try:
            for _ in range(150):
                if proc.poll() is not None:
                    break
                if ready in output.read_text():
                    yield
                    return
                time.sleep(0.1)
            raise RuntimeError(output.read_text())
        finally:
            proc.terminate()


def check_workspace(p, w):

    def click(t):
        p.get_by_role('button', name=t, exact=True).first.click()
    click('Skip for now')
    if w >= 1220:
        p.get_by_label('Case note').wait_for()
        click('Evidence')
    p.get_by_label('Support prompt').fill('Where do I find traces?')
    p.get_by_label('Support prompt').press('Enter')
    p.get_by_text('More tools → Logs', exact=True).first.wait_for()
    click('New chat')
    click('Analyse case')
    p.locator('.agentSteps div').nth(3).wait_for()
    p.locator('.replyTools').wait_for()
    if w >= 1220:
        p.get_by_text('Case evidence', exact=True).first.wait_for()
        assert p.get_by_label('Support prompt').is_visible()
    p.get_by_text('Trace ·', exact=False).first.click()
    p.locator('.logDetail').wait_for()
    click('Open case')
    p.get_by_label('Support prompt').fill('unfinished text')
    p.get_by_label('More tools').select_option('Records')
    click('Cases')
    assert p.get_by_label('Support prompt').input_value() == 'unfinished text'
    p.keyboard.press('Control+k')
    p.get_by_label('Find an action or case').fill('4550')
    p.keyboard.press('Enter')
    p.locator('.chatTop').get_by_text('CASE-DUP-4550').wait_for()
    assert p.get_by_label('Support prompt').input_value() == ''
    if w >= 1220:
        p.get_by_label('Case note').wait_for()
    p.get_by_label('Support prompt').fill('/ri')
    p.keyboard.press('Enter')
    click('Send to agent')
    p.locator('.replyTools').wait_for()
    p.get_by_label('Skills · /ask').wait_for()
    click('Prepare note')
    p.locator('.agentSteps').last.get_by_text('Writer · Internal review note').wait_for()
    click('Review draft')
    assert '1 posted, 1 pending' in p.get_by_label('Case note').input_value()
    if w >= 1220:
        p.get_by_label('Support prompt').fill('Add: I checked both entries.')
        p.get_by_label('Support prompt').press('Enter')
        click('Use revision')
        assert 'I checked both entries.' in p.get_by_label('Case note').input_value()
    p.locator('.inspector input[type=checkbox]').first.check()
    p.get_by_label('More tools').select_option('Controls')
    p.locator('.task-open').first.click()
    click('Ask copilot about this control')
    p.locator('.chatTop').get_by_text('General', exact=True).wait_for()
    p.locator('.replyTools').first.wait_for()
    p.keyboard.press('Control+k')
    p.get_by_label('Find an action or case').fill('4550')
    p.keyboard.press('Enter')
    p.locator('.chatTop').get_by_text('CASE-DUP-4550').wait_for()
    click('Review' if w <= 990 else 'Review & sign off')
    assert p.locator('.inspector input[type=checkbox]').first.is_checked()
    p.locator('.inspector input[type=checkbox]').last.check()
    click('Sign off and resolve')
    click('Reopen review')
    for n in ['Analytics', 'Controls', 'Settings', 'Logs', 'Cases']:
        click(n) if n == 'Cases' else p.get_by_label('More tools').select_option(n)


def check_coach(p, w):

    def click(t):
        p.get_by_role('button', name=t, exact=True).first.click()
    d = p.locator('dialog.training')

    def step(t):
        d.get_by_text(t, exact=True).click()
    for t in ['Start practice', 'CASE-CARD-7712 · High', 'Analyse case', 'Open dispute intake', 'A$184.22 on 2 July', 'Masked card reference, date and disputed amount']:
        step(t)
    d.locator('.space button').nth(1).click()
    step('Check selection')
    step('Handle this case')
    for c in d.get_by_role('checkbox').all():
        c.check()
    step('Sign off and escalate')
    step('Report one posted fare and flag a review if both settle')
    step('Work a case with hints')
    for t in ['Analyse this case →', 'Read case evidence →', 'I checked the evidence', 'Draft a handoff →', 'Go to review →']:
        p.get_by_text(t, exact=True).click()
    p.locator('.inspector .review').first.wait_for()


def main():
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pl:
        root = Path(folder)
        env = dict(os.environ, HTTP_PORT="8787", HTTP_HOST="127.0.0.1",
                   ALLOW_MODEL_SIMULATION="true", OPENROUTER_API_KEY="",
                   BRIDGE_AUTH_TOKEN=secrets.token_hex(32),
                   DATABASE_PATH=str(root / "test.sqlite"), LOG_FILE=str(root / "api.log"))
        api = ["node", "--import", "tsx", "server/src/index.ts"]
        web = ["node", "node_modules/vite/bin/vite.js"]
        with service(web, env, root / "web", "ready in"):
            browser = pl.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            # Keep review state and the API's per-minute message budget independent for each viewport.
            for width, height in [(1440, 900), (1024, 768), (390, 844)]:
                env["DATABASE_PATH"] = str(root / f"test-{width}.sqlite")
                with service(api, env, root / "server", "API listening"):
                    for check in [check_workspace, check_coach]:
                        page = browser.new_page(viewport={"width": width, "height": height})
                        errors = []
                        page.on("pageerror", lambda error: errors.append(str(error)))
                        page.set_default_timeout(10000)
                        page.goto("http://127.0.0.1:5173")
                        page.locator("dialog.training").wait_for()
                        check(page, width)
                        assert not errors, errors
                        page.close()
                        print("PASS", check.__name__, width)
            browser.close()


if __name__ == "__main__":
    main()
