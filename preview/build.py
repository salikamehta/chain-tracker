# Builds preview/index.html: the real app in one file, with the stand-in backend.
import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
pub = root / 'public'
html = (pub / 'index.html').read_text()
css = (pub / 'style.css').read_text()
chain = (pub / 'chain.js').read_text().replace('export function', 'function').replace('export const', 'const')
app = (pub / 'app.js').read_text()
imp = re.search(r"import \{([^}]*)\} from './chain.js';\n", app)
names = re.findall(r'export (?:function|const) (\w+)', (pub / 'chain.js').read_text())
destr = 'const {' + imp.group(1).replace(' as ', ': ') + '} = (() => {\n' + chain + '\nreturn {' + ', '.join(names) + '};\n})();\n'
app = app.replace('createClient(cfg', 'makeClient(cfg')
app = re.sub(r"^import [\s\S]*?from '[^']+';\n", '', app, flags=re.M)
chain = destr
fake = (root / 'preview' / 'fake-backend.js').read_text()
banner = '<div class="pv">Preview with sample tasks. Changes stay on this device. <button type="button" onclick="resetPreview()">Start over</button></div>'
pvcss = '.pv{background:var(--faint);color:var(--mute);font-size:13px;padding:8px max(16px,4vw);display:flex;gap:10px;align-items:center;flex-wrap:wrap}.pv button{background:none;border:0;color:var(--ink);text-decoration:underline;cursor:pointer;font:inherit;padding:6px 0}'
html = html.replace('<link rel="manifest" href="/manifest.webmanifest">\n', '').replace('<link rel="icon" href="/icon.svg" type="image/svg+xml">\n', '').replace('<link rel="apple-touch-icon" href="/icon-192.png">\n', '')
html = html.replace('<link rel="stylesheet" href="/style.css">', '<style>\n' + css + '\n' + pvcss + '\n</style>')
html = html.replace('<title>Chain Tracker</title>', '<title>Chain Tracker preview</title>\n<meta name="claude:search" content="A clickable preview of a personal task tracker where every errand is a chain of steps. Tick a step and it asks what comes next; finished steps stay visible as a trail with daily progress dots. Has Today, Waiting, Upcoming, Family and Done views, with sample tasks. Similar to a to-do list or errand planner.">')
html = html.replace('<div id="app" hidden>', '<div id="app" hidden>\n' + banner)
html = html.replace('<script type="module" src="/app.js"></script>', '<script type="module">\nconst makeClient = (() => {\n' + fake + '\nreturn createClient;\n})();\n' + chain + '\n' + app + '\n</script>')
(root / 'preview' / 'index.html').write_text(html)
print('ok', len(html))
