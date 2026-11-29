"""Add the عون 2.0 screens («رسائل عون», «رتّبي موعدك») to the web demo app served at /app.

    python tools/add_aoun2_web.py            # patch backend/app/static/aoun-app.html in place

build_app.py calls inject() too, so a fresh build from the exported prototype includes them.
Safe to run again: earlier additions (between A2 markers) are removed before adding the current ones.
"""
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
PAGE = HERE.parent / "backend" / "app" / "static" / "aoun-app.html"
MARK = '<script type="__bundler/template">'
CARD_AT = "{{ui.hood}}</span></span>\n"
SHEET_AT = "  <!-- ================= الإعدادات ================= -->"
PROFILE_BTN = '<button sc-camel-on-click="{{app.openProfile}}"'
BELL = ('<span style="display: flex; gap: 8px; align-items: center"><!--A2-BELL-->'
        '<button sc-camel-on-click="{{a2.card.inbox}}" aria-label="رسائل عون" style="position: relative; width: 40px; height: 40px; '
        'border-radius: 20px; border: none; background: #FFFFFF; color: #173F42; cursor: pointer; display: flex; align-items: center; '
        'justify-content: center; box-shadow: 0 1px 4px rgba(15,46,48,.08)"><svg width="20" height="20" sc-camel-view-box="0 0 24 24" '
        'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"></path></svg>'
        '<sc-if value="{{a2.card.dot}}" hint-placeholder-val="{{ false }}"><span style="position: absolute; top: 7px; right: 8px; '
        'width: 9px; height: 9px; border-radius: 5px; background: #F2B33D; border: 1.5px solid #FFFFFF"></span></sc-if></button>'
        '<!--/A2-BELL-->')
BELL_END = "<!--A2-BELL-END--></span><!--/A2-BELL-END-->"
CALL_OLD = "post('/demo/start', { voice, lang: this.state.lang })"
CALL_NEW = "post('/demo/start', window.__aounP ? { voice, lang: this.state.lang, p: window.__aounP } : { voice, lang: this.state.lang })"


def strip(tpl: str) -> str:
    tpl = re.sub(r"<!--A2-CARD-->.*?<!--/A2-CARD-->\n?", "", tpl, flags=re.S)
    tpl = re.sub(r"<!--A2-SHEET-->.*?<!--/A2-SHEET-->\n?", "", tpl, flags=re.S)
    tpl = re.sub(r"\n*/\*A2-JS\*/.*?/\*/A2-JS\*/\n*", "\n", tpl, flags=re.S)
    tpl = re.sub(r'<span style="display: flex; gap: 8px; align-items: center"><!--A2-BELL-->.*?<!--/A2-BELL-->', "", tpl, flags=re.S)
    return tpl.replace(BELL_END, "")


def inject(tpl: str) -> str:
    tpl = strip(tpl)
    parts = (HERE / "aoun2_web.html").read_text(encoding="utf-8")
    card = re.search(r"<!--A2-CARD-->.*?<!--/A2-CARD-->\n", parts, re.S).group(0)
    sheet = re.search(r"<!--A2-SHEET-->.*?<!--/A2-SHEET-->\n", parts, re.S).group(0)
    for anchor in (CARD_AT, SHEET_AT, PROFILE_BTN):
        if tpl.count(anchor) != 1:
            raise SystemExit(f"anchor not found exactly once: {anchor[:40]}")
    tpl = tpl.replace(CARD_AT, CARD_AT + card)
    tpl = tpl.replace(SHEET_AT, sheet + SHEET_AT)
    # The bell sits next to the settings button on the home screen.
    i = tpl.index(PROFILE_BTN)
    j = tpl.index("</button>", i) + len("</button>")
    tpl = tpl[:i] + BELL + tpl[i:j] + BELL_END + tpl[j:]
    # Calls from the web demo are about the same invented person as the 2.0 screens.
    tpl = tpl.replace(CALL_OLD, CALL_NEW)
    end = tpl.rindex("</script>")
    return tpl[:end].rstrip("\n") + "\n\n" + (HERE / "aoun2_web.js").read_text(encoding="utf-8").strip() + "\n" + tpl[end:]


def main() -> None:
    page = PAGE.read_text(encoding="utf-8")
    i = page.rindex(MARK) + len(MARK)
    k = page.rindex("</script>")
    tpl = inject(json.loads(page[i:k]))
    enc = json.dumps(tpl, ensure_ascii=False).replace("</", "<\\u002F")
    PAGE.write_text(page[:i] + enc + "\n  " + page[k:], encoding="utf-8")
    print(PAGE, PAGE.stat().st_size)


if __name__ == "__main__":
    main()
