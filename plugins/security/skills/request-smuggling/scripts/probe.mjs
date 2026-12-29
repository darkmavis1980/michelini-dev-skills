// Runs inside the test container (see test-smuggling.sh): Node backends on the ports that the nginx
// config proxies to, then raw ambiguous requests through nginx. Env: PORTS, HOST_HEADER, PATHS (JSON).
import http from 'node:http';
import net from 'node:net';

const ports = process.env.PORTS.split(' ').filter(Boolean).map(Number);
const host = process.env.HOST_HEADER;
const paths = JSON.parse(process.env.PATHS);
const CONTROL_PORT = 18081;
const CONTROL_BACKEND = 18082;
const HIDDEN = '/smuggled';

let handled = []; // what the backend processed
const backend = () =>
  http.createServer((req, res) => {
    handled.push({ url: req.url, upgrade: req.headers.upgrade });
    req.resume();
    req.on('end', () => {
      res.setHeader('X-Seen', req.url);
      res.end('ok');
    });
  });
const listen = (server, port) => new Promise((ok, no) => server.once('error', no).listen(port, ok));

// Broken on purpose: honours Content-Length but forwards the request without it, and returns only
// the first answer. Proves that the detection below works.
const brokenProxy = net.createServer((client) => {
  client.on('error', () => {});
  client.once('data', (data) => {
    const up = net.connect(CONTROL_BACKEND, '127.0.0.1', () =>
      up.write(data.toString('latin1').replace(/Content-Length:.*\r\n/i, '')),
    );
    up.on('error', () => client.destroy());
    up.once('data', (answer) => {
      client.write(answer.toString('latin1').split('HTTP/1.1 ').slice(0, 2).join('HTTP/1.1 '));
      setTimeout(() => (up.destroy(), client.end()), 200);
    });
  });
});

function send(port, raw) {
  return new Promise((resolve) => {
    let out = '';
    const socket = net.connect(port, '127.0.0.1', () => socket.write(Buffer.from(raw, 'latin1')));
    const done = () => (socket.destroy(), resolve(out));
    socket.setTimeout(700, done);
    socket.on('data', (d) => (out += d.toString('latin1')));
    socket.on('error', done);
    socket.on('close', done);
  });
}

const hidden = `GET ${HIDDEN} HTTP/1.1\r\nHost: ${host}\r\n\r\n`;
const post = (path, headers, body, version = '1.1') =>
  `POST ${path} HTTP/${version}\r\nHost: ${host}\r\n${headers.join('\r\n')}\r\n\r\n${body}`;
const chunkedEnd = `0\r\n\r\n${hidden}`;
const cl = (body) => `Content-Length: ${body.length}`;
const te = (line) => (path) => post(path, [cl(chunkedEnd), line], chunkedEnd);
const oneChunk = `${hidden.length.toString(16)}\r\n${hidden}\r\n0\r\n\r\n`;

const probes = {
  'CL.TE (both headers)': te('Transfer-Encoding: chunked'),
  'TE.CL (both headers)': (p) => post(p, ['Content-Length: 4', 'Transfer-Encoding: chunked'], oneChunk),
  'TE: space before colon': te('Transfer-Encoding : chunked'),
  'TE: tab before value': te('Transfer-Encoding:\tchunked'),
  'TE: vertical tab': te('Transfer-Encoding: \x0bchunked'),
  'TE: unknown value': te('Transfer-Encoding: xchunked'),
  'TE: list with identity': te('Transfer-Encoding: chunked, identity'),
  'TE: sent twice': te('Transfer-Encoding: chunked\r\nTransfer-Encoding: x'),
  'TE: folded line': te('Transfer-Encoding:\r\n chunked'),
  'TE: hidden after bare LF': te('X-A: b\nTransfer-Encoding: chunked'),
  'TE: hidden after bare CR': te('X-A: b\rTransfer-Encoding: chunked'),
  'TE: underscore name': te('Transfer_Encoding: chunked'),
  'TE on HTTP/1.0': (p) => post(p, ['Connection: keep-alive', 'Transfer-Encoding: chunked'], chunkedEnd, '1.0'),
  'CL: two different values': (p) => post(p, ['Content-Length: 0', cl(hidden)], hidden),
  'CL: plus sign': (p) => post(p, [`Content-Length: +${hidden.length}`], hidden),
  'CL: list of values': (p) => post(p, [`Content-Length: 0, ${hidden.length}`], hidden),
  'CL.0 (body on GET)': (p) => post(p, [cl(hidden)], hidden).replace('POST', 'GET'),
  'CL.0 (body on POST)': (p) => post(p, [cl(hidden)], hidden),
  'Connection drops CL': (p) => post(p, ['Connection: keep-alive, Content-Length', cl(hidden)], hidden),
  'Chunk size with spaces': (p) => post(p, ['Transfer-Encoding: chunked'], `0 \r\n\r\n${hidden}`),
  'Chunk extension, bare LF': (p) => post(p, ['Transfer-Encoding: chunked'], `0;a\n\r\n${hidden}`),
  'Chunk size overflow': (p) => post(p, ['Transfer-Encoding: chunked'], `10000000000000000\r\n${hidden}\r\n0\r\n\r\n`),
};

/** A request that the backend handled, but that the client never got an answer for, was smuggled. */
async function run(port, raw) {
  handled = [];
  const answer = await send(port, raw);
  await new Promise((r) => setTimeout(r, 100));
  const answered = [...answer.matchAll(/^X-Seen: (.*)\r$/gim)].filter((m) => m[1] === HIDDEN).length;
  const reached = handled.filter((r) => r.url === HIDDEN).length;
  const codes = [...answer.matchAll(/^HTTP\/1\.[01] (\d{3})/gm)].map((m) => m[1]).join(',') || 'closed';
  return { smuggled: reached > answered, codes, forwarded: handled.length > 0 };
}

await Promise.all(ports.map((p) => listen(backend(), p)));
await listen(backend(), CONTROL_BACKEND);
await listen(brokenProxy, CONTROL_PORT);

const control = await run(CONTROL_PORT, probes['CL.0 (body on POST)']('/'));
if (!control.smuggled) {
  console.log('CONTROL FAILED: the broken proxy was not caught, so this test proves nothing');
  process.exit(3);
}
console.log('OK       control: smuggling through a proxy that is broken on purpose was caught');

let bad = 0;
for (const path of paths) {
  console.log(`\n## ${path}`);
  handled = [];
  const normal = await send(80, `GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
  if (handled.length !== 1) {
    bad++;
    console.log(`FAIL     a normal request did not reach the backend (${normal.split('\r\n')[0]}): check --host and --path`);
    continue;
  }
  for (const [name, build] of Object.entries(probes)) {
    const r = await run(80, build(path));
    if (r.smuggled) bad++;
    console.log(
      `${r.smuggled ? 'SMUGGLED' : 'OK      '} ${name.padEnd(28)} ${r.codes.padEnd(8)} ${r.forwarded ? 'forwarded safely' : 'stopped by nginx'}`.replace(
        r.smuggled ? 'forwarded safely' : '\0',
        'reached the backend unseen',
      ),
    );
  }
  handled = [];
  await send(
    80,
    `GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade, HTTP2-Settings\r\nUpgrade: h2c\r\nHTTP2-Settings: AAMAAABkAARAAAAAAAIAAAAA\r\n\r\n`,
  );
  const passed = handled.some((r) => r.upgrade);
  console.log(
    passed
      ? 'CHECK    h2c upgrade                 nginx passes it on: only harmful if the backend speaks h2c'
      : 'OK       h2c upgrade                 not passed on',
  );
}
process.exit(bad ? 1 : 0);
