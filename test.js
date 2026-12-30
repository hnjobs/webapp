// The browser part of test.sh: node test.js <url>
const { spawn } = require('child_process');
const { mkdtempSync, writeFileSync } = require('fs');
const assert = require('assert');

const url = process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function openPage(port) {
    const profile = mkdtempSync(require('os').tmpdir() + '/chrome-');
    const chrome = spawn(process.env.CHROME || 'google-chrome',
        ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'],
        { stdio: 'ignore' });
    chrome.on('error', e => { console.error('FAILED: ' + e.message); process.exit(1); });
    process.on('exit', () => chrome.kill());

    let page;
    for (let i = 0; !page; i++) {
        await sleep(500);
        page = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null);
        assert(page || i < 60, "the browser didn't start");
    }

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    const waiting = new Map(), errors = [];
    let id = 0;
    ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
        waiting.get(m.id)?.(m.result);
    };
    const send = (method, params) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    await send('Runtime.enable');
    await send('Page.enable');

    const run = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const until = async (what, expression) => {
        for (let i = 0; i < 150; i++) { if (await run(expression)) return; await sleep(200); }
        assert.fail(`${what}; the page: ${await run('document.body.innerText')}; errors: ${errors}`);
    };
    return { send, run, until, errors };
}

(async () => {
    const { send, run, until, errors } = await openPage(9333);
    const has = s => `document.body.innerText.includes(${JSON.stringify(s)})`;
    const key = type => send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });

    console.log('a search typed in');
    await send('Page.navigate', { url });
    await until('no search box', `document.activeElement.matches('input[type=text]')`);
    await send('Input.insertText', { text: 'linux' });
    await key('rawKeyDown');
    await key('keyUp');
    await until('no highlighted result', `document.querySelector('.panel-body em')?.innerText === 'Linux'`);
    assert(await run(`!!document.querySelector('a[href="https://example.com/linux/jobs"]')`), 'the highlight broke the link');
    assert(await run(`!!document.querySelector('a[href="https://news.ycombinator.com/item?id=101"]')`), 'no link to the post');
    assert.match(await run(`document.querySelector('.panel-body em').closest('.panel').innerText`), /^(?=.*Thursday)(?=.*January)(?=.*2026)/);
    assert(!await run(has('Java developer')), "a job that doesn't match");
    assert.equal(await run('location.hash'), '#linux');

    if (process.env.SCREENSHOT) {
        await sleep(1500);
        writeFileSync(process.env.SCREENSHOT, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
    }

    console.log('a search from the address');
    await run(`location.hash = 'nosuchword'`);
    await until('no message without results', has('No results'));

    assert.deepEqual(errors, []);
    process.exit(0);
})().catch(e => { console.error('FAILED: ' + e.message); process.exit(1); });
