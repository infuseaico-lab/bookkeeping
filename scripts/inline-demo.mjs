// Turns the demo build (dist-demo/) into one self-contained HTML page: dist-demo/ledgerly-demo.html
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist-demo';
const assets = readdirSync(join(dir, 'assets'));
const css = assets.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(dir, 'assets', f), 'utf8')).join('\n');
const js = assets.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dir, 'assets', f), 'utf8')).join('\n');
const favicon = `data:image/svg+xml;base64,${readFileSync('public/favicon.svg').toString('base64')}`;

const html = `<title>Ledgerly Demo</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="icon" href="${favicon}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wdth,wght@75..125,400..700&family=Instrument+Sans:ital,wdth,wght@0,75..100,400..700;1,75..100,400..700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light}
html,body{background:rgb(var(--paper,246 247 251))}
${css.replace(/<\/style/gi, '<\\/style')}
</style>
<div id="root"></div>
<script type="module">
${js.replace(/<\/script/gi, '<\\/script')}
</script>
`;
writeFileSync(join(dir, 'ledgerly-demo.html'), html);
console.log(`wrote ${join(dir, 'ledgerly-demo.html')} (${(html.length / 1024).toFixed(0)} KB)`);
